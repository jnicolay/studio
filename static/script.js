
/* =========================================================
   STUDIO — ROOM BOOKING SYSTEM

   01. Globaler Zustand
   02. Hilfsfunktionen
   03. Buchungsdialog
   04. Echtzeitkalender
   05. Verfügbarkeitsprüfung
   06. Uhrzeit-Auswahl
   07. Buchungen speichern
   08. Buchungen löschen
   09. Initialisierung
   ========================================================= */


/* =========================================================
   01. GLOBALER ZUSTAND
   ========================================================= */

// Bestehende Buchungen des ausgewählten Raums
let roomBookings = [];

// Wurde die Verfügbarkeit erfolgreich geladen?
let availabilityReady = false;

// Veraltete API-Antworten erkennen
let availabilityRequest = 0;

// Dialogmodus: create, edit oder view
let dialogMode = "create";

// ID der aktuell bearbeiteten Buchung
let activeBookingId = "";

// Verhindert mehrfaches Speichern oder Löschen
let busy = false;


/* =========================================================
   02. HILFSFUNKTIONEN
   ========================================================= */

// Kurzform für document.getElementById()
function $(id) {
    return document.getElementById(id);
}


// Uhrzeit in Minuten seit Mitternacht umrechnen
// Beispiel: "09:30" → 570
function timeToMinutes(time) {

    const [hours, minutes] = time.split(":").map(Number);

    return hours * 60 + minutes;

}


// Minuten wieder in eine Uhrzeit umwandeln
// Beispiel: 570 → "09:30"
function minutesToTime(minutes) {

    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;

    return (
        String(hours).padStart(2, "0") +
        ":" +
        String(mins).padStart(2, "0")
    );

}


// Lokales Datum im SQLite-Format YYYY-MM-DD
function getLocalDate(now = new Date()) {

    const year = now.getFullYear();

    const month = String(
        now.getMonth() + 1
    ).padStart(2, "0");

    const day = String(
        now.getDate()
    ).padStart(2, "0");

    return `${year}-${month}-${day}`;

}


// Fehlermeldung innerhalb des Dialogs anzeigen
function showError(message) {

    $("booking-error").textContent = message;
    $("booking-error").hidden = false;

}


// Fehlermeldung ausblenden
function clearError() {

    $("booking-error").textContent = "";
    $("booking-error").hidden = true;

}


// Alle Uhrzeit-Optionen wieder freigeben
function resetTimeOptions() {

    const selects = [
        $("booking-start"),
        $("booking-end")
    ];

    for (const select of selects) {

        for (const option of select.options) {

            option.disabled = false;
            option.hidden = false;

        }

    }

}


// Prüfen, ob eine bestimmte Option auswählbar ist
function isValidOption(select, value) {

    return Array.from(select.options).some(
        option =>
            option.value === value &&
            !option.disabled
    );

}


// Prüfen, ob zwei Zeiträume kollidieren
function overlaps(start, end, booking) {

    return (
        booking.start_time < end &&
        booking.end_time > start
    );

}


// Status des Speichern-Buttons aktualisieren
function updateSubmitButton() {

    const start = $("booking-start").value;
    const end = $("booking-end").value;

    $("booking-submit").disabled =

        busy ||
        !availabilityReady ||
        dialogMode === "view" ||
        !start ||
        !end ||
        !isValidOption($("booking-start"), start) ||
        !isValidOption($("booking-end"), end) ||
        start >= end;

}


// Formular für vergangene Buchungen sperren
function setReadOnly(readOnly) {

    const fields = [
        "booking-title",
        "booking-date",
        "booking-start",
        "booking-end"
    ];

    for (const id of fields) {

        $(id).disabled = readOnly;

    }

    $("booking-submit").hidden = readOnly;

}


/* =========================================================
   03. BUCHUNGSDIALOG
   ========================================================= */


// Dialog für eine NEUE Buchung öffnen
function openBooking(element) {

    if (busy) return;

    $("booking-title")
    .querySelectorAll('[data-legacy="true"]')
    .forEach(option => option.remove());

    // Alte API-Anfragen ungültig machen
    availabilityRequest++;
    availabilityReady = false;
    roomBookings = [];

    // Neuen Dialogzustand setzen
    dialogMode = "create";
    activeBookingId = "";

    setReadOnly(false);
    resetTimeOptions();
    clearError();

    // Versteckte Formularfelder zurücksetzen
    $("booking-id").value = "";

    if ($("booking-mode")) {
        $("booking-mode").value = "create";
    }

    // Überschrift und Buttons zurücksetzen
    $("dialog-title").textContent = "Neue Buchung";

    $("booking-submit").textContent =
        "Buchung bestätigen";

    $("delete-booking-button").hidden = true;

    $("booking-title").value = "Probe";

    // Daten des angeklickten Kalenderfeldes
    const roomId = element.dataset.room;
    const roomName = element.dataset.name;
    const startTime = element.dataset.time;

    const calendar = $("calendar-grid");

    // Raum und Datum übernehmen
    $("booking-room").value = roomId;
    $("booking-room-name").value = roomName;
    $("booking-date").value = calendar.dataset.date;

    // Standarddauer: 60 Minuten
    const closingTime =
        Number(calendar.dataset.endHour) * 60;

    const endMinutes = Math.min(
        timeToMinutes(startTime) + 60,
        closingTime
    );

    const endTime = minutesToTime(endMinutes);

    // Angeklickte Uhrzeit ausdrücklich übernehmen
    $("booking-start").value = startTime;
    $("booking-end").value = endTime;

    $("booking-dialog").showModal();

    // Erst nach dem Laden der Verfügbarkeit
    // werden die endgültigen Optionen gesetzt
    loadAvailability(startTime, endTime);

}


// Dialog für eine BESTEHENDE Buchung öffnen
function openEditBooking(element) {

    if (busy) return;

    $("booking-title")
    .querySelectorAll('[data-legacy="true"]')
    .forEach(option => option.remove());

    availabilityRequest++;
    availabilityReady = false;
    roomBookings = [];

    const booking = element.dataset;

    // Ohne gültige Buchungs-ID keine Bearbeitung
    if (!/^[1-9]\d*$/.test(booking.id || "")) {

        console.error(
            "Buchungs-ID fehlt oder ist ungültig:",
            booking
        );

        alert("Diese Buchung hat keine gültige ID.");

        return;

    }

    const bookingStart = new Date(
        `${booking.date}T${booking.start}:00`
    );

    const isPast = bookingStart <= new Date();

    // WICHTIG:
    // Die Buchungs-ID bleibt zusätzlich in JavaScript
    // gespeichert und nicht nur im HTML-Formular.
    activeBookingId = booking.id;

    dialogMode = isPast ? "view" : "edit";

    setReadOnly(false);
    resetTimeOptions();
    clearError();

    // Bestehende Buchungsdaten übernehmen
    $("booking-id").value = activeBookingId;

    if ($("booking-mode")) {
        $("booking-mode").value = dialogMode;
    }

    $("booking-room").value = booking.room;
    $("booking-room-name").value = booking.name;
    const titleSelect = $("booking-title");

    // Ältere Buchungen mit freiem Titel weiterhin unterstützen.
    if (!Array.from(titleSelect.options).some(
        option => option.value === booking.title
    )) {
        const option = new Option(booking.title, booking.title);
        option.dataset.legacy = "true";
        titleSelect.add(option);
    }

    titleSelect.value = booking.title;
    $("booking-date").value = booking.date;

    $("booking-start").value = booking.start;
    $("booking-end").value = booking.end;

    // Dialog entsprechend dem Modus gestalten
    $("dialog-title").textContent = isPast
        ? "Buchungsdetails"
        : "Buchung bearbeiten";

    $("booking-submit").textContent =
        "Änderungen speichern";

    $("delete-booking-button").hidden = isPast;

    $("booking-dialog").showModal();

    console.log(
        "Dialogmodus:", dialogMode,
        "Buchungs-ID:", activeBookingId
    );

    // Vergangene Buchungen nur anzeigen
    if (isPast) {

        setReadOnly(true);

        $("availability-info").hidden = true;

        updateSubmitButton();

        return;

    }

    // Eigene Buchung wird bei der API ausgeschlossen.
    // Ursprüngliche Zeiten werden bevorzugt.
    loadAvailability(booking.start, booking.end);

}


// Buchungsdialog schließen
function closeBooking() {

    if (busy) return;

    $("booking-dialog").close();

}


// Dialogzustand beim Schließen zurücksetzen
function resetDialogState() {

    availabilityRequest++;
    availabilityReady = false;

    roomBookings = [];

    activeBookingId = "";
    dialogMode = "create";

    clearError();

}


/* =========================================================
   04. ECHTZEITKALENDER
   ========================================================= */


// Rote Linie für die aktuelle Uhrzeit positionieren
function updateCurrentTime() {

    const calendar = $("calendar-grid");

    if (!calendar) return;

    const line = $("current-time-line");
    const label = $("current-time-label");

    if (!line || !label) return;

    const now = new Date();

    const today = getLocalDate(now);

    const selectedDate = calendar.dataset.date;

    const startHour = Number(
        calendar.dataset.startHour
    );

    const endHour = Number(
        calendar.dataset.endHour
    );

    const currentMinutes =
        now.getHours() * 60 +
        now.getMinutes() +
        now.getSeconds() / 60;

    // Linie nur heute und innerhalb der Öffnungszeiten
    if (
        selectedDate !== today ||
        currentMinutes < startHour * 60 ||
        currentMinutes >= endHour * 60
    ) {

        line.style.display = "none";

        return;

    }

    // Tatsächliche Höhe der Raumspalten verwenden
    const roomColumn = calendar.querySelector(
        ".room-column"
    );

    if (!roomColumn) {

        line.style.display = "none";

        return;

    }

    const totalMinutes =
        (endHour - startHour) * 60;

    const elapsedMinutes =
        currentMinutes - startHour * 60;

    const progress =
        elapsedMinutes / totalMinutes;

    const top =
        roomColumn.offsetTop +
        progress * roomColumn.offsetHeight;

    // Position der Linie setzen
    line.style.top = `${top}px`;
    line.style.display = "block";

    // Uhrzeit anzeigen
    label.textContent = minutesToTime(
        Math.floor(currentMinutes)
    );

}


// Vergangene Kalenderfelder sperren
function updatePastSlots() {

    const calendar = $("calendar-grid");

    if (!calendar) return;

    const selectedDate = calendar.dataset.date;

    const now = new Date();
    const today = getLocalDate(now);

    const currentMinutes =
        now.getHours() * 60 +
        now.getMinutes() +
        now.getSeconds() / 60;

    const slots = calendar.querySelectorAll(
        ".hour-slot"
    );

    slots.forEach(slot => {

        if (!slot.dataset.time) return;

        const slotMinutes = timeToMinutes(
            slot.dataset.time
        );

        const isPast =
            selectedDate < today ||
            (
                selectedDate === today &&
                slotMinutes < currentMinutes
            );

        slot.disabled = isPast;

    });

}


// Gesamten Echtzeitkalender aktualisieren
function updateCalendar() {

    updateCurrentTime();
    updatePastSlots();

}


/* =========================================================
   05. VERFÜGBARKEITSPRÜFUNG
   ========================================================= */


// Buchungen für Raum und Datum vom Server abrufen
async function loadAvailability(
    preferredStart = null,
    preferredEnd = null
) {

    if (dialogMode === "view") return;

    const roomId = $("booking-room").value;
    const selectedDate = $("booking-date").value;

    // Bisherige Auswahl merken, bevor Optionen
    // verändert oder deaktiviert werden.
    const desiredStart =
        preferredStart || $("booking-start").value;

    const desiredEnd =
        preferredEnd || $("booking-end").value;

    const requestId = ++availabilityRequest;

    availabilityReady = false;

    updateSubmitButton();

    $("booking-start").disabled = true;
    $("booking-end").disabled = true;

    $("availability-info").hidden = false;

    $("availability-title").textContent =
        "Verfügbarkeit wird geprüft …";

    $("availability-description").textContent = "";

    try {

        // URL-Parameter für die API erstellen
        const params = new URLSearchParams({
            room_id: roomId,
            date: selectedDate
        });

        // ENTSCHEIDEND:
        // Beim Bearbeiten die eigene Buchung ignorieren.
        if (
            dialogMode === "edit" &&
            activeBookingId
        ) {

            params.set(
                "exclude_id",
                activeBookingId
            );

        }

        console.log(
            "Availability:",
            params.toString()
        );

        const response = await fetch(
            `/api/availability?${params}`,
            { cache: "no-store" }
        );

        if (!response.ok) {

            throw new Error(
                "Verfügbarkeit konnte nicht geladen werden."
            );

        }

        const data = await response.json();

        // Alte Antworten nicht mehr verarbeiten
        if (
            requestId !== availabilityRequest ||
            !$("booking-dialog").open
        ) {

            return;

        }

        if (!Array.isArray(data.bookings)) {

            throw new Error(
                "Ungültige API-Antwort."
            );

        }

        // Sicherheitshalber nach Startzeit sortieren
        roomBookings = data.bookings.sort(
            (a, b) =>
                a.start_time.localeCompare(
                    b.start_time
                )
        );

        availabilityReady = true;

        resetTimeOptions();

        // Gewünschte Uhrzeiten nach dem Reset übernehmen
        updateStartTimeOptions(desiredStart);

        updateEndTimeOptions(desiredEnd);

        $("booking-start").disabled =
            !$("booking-start").value;

        updateSubmitButton();

    } catch (error) {

        if (requestId !== availabilityRequest) {

            return;

        }

        availabilityReady = false;

        $("availability-title").textContent =
            "Verfügbarkeit nicht abrufbar";

        $("availability-description").textContent =
            "Bitte wähle das Datum erneut aus.";

        console.error(error);

        updateSubmitButton();

    }

}


/* =========================================================
   06. UHRZEIT-AUSWAHL
   ========================================================= */


// Verfügbare Startzeiten ermitteln
function updateStartTimeOptions(
    preferredStart = null
) {

    const start = $("booking-start");
    const end = $("booking-end");

    const selectedDate = $("booking-date").value;

    const now = new Date();
    const today = getLocalDate(now);

    const currentMinutes =
        now.getHours() * 60 +
        now.getMinutes() +
        now.getSeconds() / 60;

    // Auswahl vor dem Filtern speichern
    const desiredStart =
        preferredStart || start.value;

    for (const option of start.options) {

        const time = option.value;

        const timeMinutes = timeToMinutes(time);

        // Vergangene Zeiten ausschließen
        const isPast =
            selectedDate < today ||
            (
                selectedDate === today &&
                timeMinutes < currentMinutes
            );

        // Kleinste mögliche Buchung: 15 Minuten
        const minimumEnd = minutesToTime(
            timeMinutes + 15
        );

        // Auch teilweise belegte Viertelstunden
        // dürfen nicht auswählbar sein.
        const isOccupied = roomBookings.some(
            booking =>
                overlaps(
                    time,
                    minimumEnd,
                    booking
                )
        );

        const hasEndOption = Array.from(
            end.options
        ).some(
            option => option.value === minimumEnd
        );

        option.disabled =
            isPast ||
            isOccupied ||
            !hasEndOption;

        option.hidden = option.disabled;

    }

    // Bevorzugte Startzeit unbedingt erhalten
    if (
        desiredStart &&
        isValidOption(start, desiredStart)
    ) {

        start.value = desiredStart;

        return;

    }

    // Falls nicht verfügbar:
    // nächste freie Zeit AB der gewünschten Uhrzeit.
    // Nicht automatisch auf 08:00 zurückspringen.
    const nextAvailable = Array.from(
        start.options
    ).find(
        option =>
            !option.disabled &&
            (
                !desiredStart ||
                option.value >= desiredStart
            )
    );

    start.value = nextAvailable
        ? nextAvailable.value
        : "";

    // Wenn später keine freie Zeit mehr vorhanden ist,
    // keine andere Uhrzeit stillschweigend auswählen.
    if (!start.value && desiredStart) {

        const anyAvailable = Array.from(
            start.options
        ).some(
            option => !option.disabled
        );

        if (anyAvailable) {

            showError(
                "Ab der gewählten Uhrzeit ist keine Buchung mehr möglich. Bitte wähle eine andere Startzeit."
            );

        }

    }

}


// Endzeit auf den tatsächlich freien Zeitraum begrenzen
function updateEndTimeOptions(
    preferredEnd = null
) {

    const start = $("booking-start");
    const end = $("booking-end");

    const info = $("availability-info");
    const title = $("availability-title");

    const description =
        $("availability-description");

    if (
        !availabilityReady ||
        dialogMode === "view"
    ) {

        updateSubmitButton();

        return;

    }

    // Keine Startzeit verfügbar
    if (!start.value) {

        end.value = "";
        end.disabled = true;

        info.hidden = false;

        title.textContent =
            "Keine Startzeit ausgewählt";

        description.textContent =
            "Bitte wähle eine verfügbare Uhrzeit.";

        updateSubmitButton();

        return;

    }

    // Bisher gewünschte Endzeit merken
    const desiredEnd =
        preferredEnd || end.value;

    // Nächste bestehende Buchung finden
    const nextBooking = roomBookings.find(
        booking =>
            booking.start_time > start.value
    );

    // Letzte Uhrzeit des Tages, beispielsweise 22:00
    const closingTime =
        end.options[end.options.length - 1].value;

    // Tatsächliche Grenze der Verfügbarkeit
    const maxEnd = nextBooking
        ? (
            nextBooking.start_time < closingTime
                ? nextBooking.start_time
                : closingTime
        )
        : closingTime;

    // Erlaubte Endzeiten bestimmen
    for (const option of end.options) {

        const allowed =

            option.value > start.value &&
            option.value <= maxEnd &&

            !roomBookings.some(
                booking =>
                    overlaps(
                        start.value,
                        option.value,
                        booking
                    )
            );

        option.disabled = !allowed;
        option.hidden = !allowed;

    }

    const availableOptions = Array.from(
        end.options
    ).filter(
        option => !option.disabled
    );

    // Gewünschte Endzeit erhalten, falls möglich
    if (
        desiredEnd &&
        isValidOption(end, desiredEnd)
    ) {

        end.value = desiredEnd;

    } else {

        // Standarddauer: höchstens 60 Minuten
        const standardEnd = minutesToTime(
            timeToMinutes(start.value) + 60
        );

        const suitableOptions =
            availableOptions.filter(
                option =>
                    option.value <= standardEnd
            );

        end.value =

            suitableOptions[
                suitableOptions.length - 1
            ]?.value ||

            availableOptions[0]?.value ||

            "";

    }

    end.disabled = !end.value;

    // Letzte tatsächlich buchbare Endzeit im 15-Minuten-Raster
    const latestBookable =
        availableOptions[
            availableOptions.length - 1
        ]?.value;

    if (!latestBookable) {

        title.textContent =
            "Keine Buchung möglich";

        description.textContent =
            "Es sind weniger als 15 Minuten verfügbar.";

        updateSubmitButton();

        return;

    }

    // Maximale Buchungsdauer berechnen
    const maxDuration =
        timeToMinutes(latestBookable) -
        timeToMinutes(start.value);

    info.hidden = false;

    title.textContent =
        `Verfügbar bis ${maxEnd} Uhr`;

    description.textContent =
        `Maximal ${maxDuration} Minuten buchbar.`;

    if (
        nextBooking &&
        nextBooking.start_time <= closingTime
    ) {

        description.textContent +=
            " Danach folgt eine weitere Buchung.";

    } else {

        description.textContent +=
            " Danach endet die Öffnungszeit.";

    }

    updateSubmitButton();

}


/* =========================================================
   07. BUCHUNGEN SPEICHERN
   ========================================================= */


async function saveBooking(event) {

    // Normales Abschicken des Formulars verhindern
    event.preventDefault();

    if (
        busy ||
        !availabilityReady ||
        dialogMode === "view"
    ) {

        return;

    }

    clearError();

    // Prüfen, ob beim Bearbeiten eine ID existiert
    if (
        dialogMode === "edit" &&
        !/^[1-9]\d*$/.test(activeBookingId)
    ) {

        showError(
            "Buchungs-ID fehlt. Bearbeitung abgebrochen."
        );

        return;

    }

    const start = $("booking-start").value;
    const end = $("booking-end").value;

    if (
        !isValidOption($("booking-start"), start) ||
        !isValidOption($("booking-end"), end) ||
        start >= end
    ) {

        showError(
            "Bitte wähle einen gültigen Zeitraum."
        );

        return;

    }

    // Formulardaten auslesen
    const formData = new FormData(
        event.currentTarget
    );

    /*
       WICHTIGSTE FEHLERKORREKTUR:

       Die Buchungs-ID wird ausdrücklich in die
       Formulardaten geschrieben.

       Dadurch ist die ID beim Abschicken nicht
       allein vom versteckten HTML-Feld abhängig.
    */

    formData.set(
        "booking_id",
        dialogMode === "edit"
            ? activeBookingId
            : ""
    );

    formData.set("mode", dialogMode);

    console.log(
        "Gesendete Buchungsdaten:",
        Object.fromEntries(formData)
    );

    busy = true;

    updateSubmitButton();

    $("delete-booking-button").disabled = true;

    try {

        const response = await fetch("/book", {

            method: "POST",
            body: formData

        });

        // Erfolgreich gespeichert:
        // zum aktualisierten Kalender wechseln
        if (response.redirected && response.ok) {

            window.location.href = response.url;

            return;

        }

        // Buchungskonflikt
        if (response.status === 409) {

            // Verfügbarkeit erneut vom Server laden
            await loadAvailability(start, end);

            showError(
                "Dieser Zeitraum ist inzwischen belegt. Bitte überprüfe die aktualisierten Uhrzeiten."
            );

        } else if (!response.ok) {

            // Fehlermeldung von Flask anzeigen
            showError(
                await response.text()
            );

        } else {

            showError(
                "Unerwartete Serverantwort."
            );

        }

    } catch (error) {

        console.error(error);

        showError(
            "Die Buchung konnte nicht gespeichert werden. Bitte überprüfe deine Verbindung."
        );

    } finally {

        busy = false;

        $("delete-booking-button").disabled = false;

        updateSubmitButton();

    }

}


/* =========================================================
   08. BUCHUNGEN LÖSCHEN
   ========================================================= */


async function deleteBooking() {

    if (
        busy ||
        dialogMode !== "edit" ||
        !/^[1-9]\d*$/.test(activeBookingId)
    ) {

        return;

    }

    const confirmed = window.confirm(
        "Möchtest du diese Buchung wirklich löschen?"
    );

    if (!confirmed) return;

    clearError();

    busy = true;

    updateSubmitButton();

    $("delete-booking-button").disabled = true;

    try {

        const response = await fetch(

            `/bookings/${activeBookingId}/delete`,

            {
                method: "POST"
            }

        );

        if (response.redirected && response.ok) {

            window.location.href = response.url;

            return;

        }

        if (!response.ok) {

            showError(
                await response.text()
            );

        } else {

            showError(
                "Unerwartete Serverantwort."
            );

        }

    } catch (error) {

        console.error(error);

        showError(
            "Die Buchung konnte nicht gelöscht werden."
        );

    } finally {

        busy = false;

        $("delete-booking-button").disabled = false;

        updateSubmitButton();

    }

}


/* =========================================================
   09. INITIALISIERUNG
   ========================================================= */


document.addEventListener(
    "DOMContentLoaded",

    function () {

        // Echtzeitkalender starten
        updateCalendar();

        setInterval(
            updateCalendar,
            10000
        );

        window.addEventListener(
            "resize",
            updateCurrentTime
        );

        // Auf Unterseiten ohne Buchungsdialog
        // werden keine Formular-Events benötigt.
        if (!$("booking-dialog")) return;

        // Benötigte HTML-Elemente überprüfen
        const requiredIds = [

            "booking-id",
            "booking-room",
            "booking-room-name",
            "booking-title",
            "booking-date",
            "booking-start",
            "booking-end",
            "booking-form",
            "booking-submit",
            "booking-error",
            "dialog-title",
            "delete-booking-button",
            "availability-info",
            "availability-title",
            "availability-description"

        ];

        const missingIds = requiredIds.filter(
            id => !$(id)
        );

        if (missingIds.length > 0) {

            console.error(
                "Fehlende HTML-Elemente:",
                missingIds
            );

            if ($("booking-submit")) {

                $("booking-submit").disabled = true;

            }

            return;

        }

        // Datum verändert:
        // Belegung erneut vom Server laden.
        $("booking-date").addEventListener(
            "change",
            () => {

                clearError();

                loadAvailability();

            }
        );

        // Startzeit verändert:
        // mögliche Endzeiten neu berechnen.
        $("booking-start").addEventListener(
            "change",
            () => {

                clearError();

                updateEndTimeOptions();

            }
        );

        // Endzeit verändert
        $("booking-end").addEventListener(
            "change",
            updateSubmitButton
        );

        // Formular speichern
        $("booking-form").addEventListener(
            "submit",
            saveBooking
        );

        // Dialog geschlossen:
        // alte API-Anfragen ungültig machen.
        $("booking-dialog").addEventListener(
            "close",
            resetDialogState
        );

        // Escape während des Speicherns verhindern
        $("booking-dialog").addEventListener(
            "cancel",
            event => {

                if (busy) {

                    event.preventDefault();

                }

            }
        );

        console.log(
            "Studio erfolgreich initialisiert."
        );

    }

);
