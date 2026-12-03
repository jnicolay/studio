
function openBooking(element) {
    setReadOnly(false);
    resetTimeOptions();
    document.getElementById("booking-id").value = "";
    document.getElementById("booking-title").value = "";
    document.getElementById("dialog-title").textContent =
        "Neue Buchung";
    document.getElementById("booking-submit").textContent =
        "Buchung bestätigen";
    document.getElementById("delete-booking-button").hidden = true;

    const roomId = element.dataset.room;
    const roomName = element.dataset.name;
    const startTime = element.dataset.time;

    document.getElementById("booking-room").value = roomId;

    document.getElementById("booking-room-name").value = roomName;

    document.getElementById("booking-start").value = startTime;


    // Standarddauer: 60 Minuten

    const [hours, minutes] = startTime.split(":").map(Number);

    const endMinutes = Math.min(
        hours * 60 + minutes + 60,
        22 * 60
    );

    const endHours = Math.floor(endMinutes / 60);
    const endMins = endMinutes % 60;

    const endTime =
        String(endHours).padStart(2, "0") + ":" +
        String(endMins).padStart(2, "0");

    document.getElementById("booking-end").value = endTime;

    document.getElementById("booking-date").value =
        document.getElementById("calendar-grid").dataset.date;

    document.getElementById("booking-error").hidden = true;

    document.getElementById("booking-dialog").showModal();

    loadAvailability(startTime);

}


function openEditBooking(element) {

    const booking = element.dataset;

    const bookingStart = new Date(
        `${booking.date}T${booking.start}:00`
    );

    const isPast = bookingStart <= new Date();


    // Buchungsdaten übernehmen

    document.getElementById("booking-id").value =
        booking.id;

    document.getElementById("booking-room").value =
        booking.room;

    document.getElementById("booking-room-name").value =
        booking.name;

    document.getElementById("booking-title").value =
        booking.title;

    document.getElementById("booking-date").value =
        booking.date;


    // Dialog umbenennen

    document.getElementById("dialog-title").textContent =
        isPast ? "Buchungsdetails" : "Buchung bearbeiten";

    document.getElementById("booking-submit").textContent =
        "Änderungen speichern";

    document.getElementById("delete-booking-button").hidden =
        isPast;

    document.getElementById("booking-error").hidden = true;


    // Dialog öffnen

    document.getElementById("booking-dialog").showModal();


    // Vergangene Buchungen nur anzeigen

    if (isPast) {

        resetTimeOptions();

        document.getElementById("booking-start").value =
            booking.start;

        document.getElementById("booking-end").value =
            booking.end;

        setReadOnly(true);

        document.getElementById("availability-info").hidden =
            true;

        return;

    }


    // Zukünftige Buchung bearbeiten

    setReadOnly(false);

    loadAvailability(booking.start, booking.end);

}

function resetTimeOptions() {

    const selects = [
        document.getElementById("booking-start"),
        document.getElementById("booking-end")
    ];

    for (const select of selects) {

        for (const option of select.options) {
            option.disabled = false;
            option.hidden = false;
        }

    }

}

function setReadOnly(readOnly) {

    const fields = [
        "booking-title",
        "booking-date",
        "booking-start",
        "booking-end"
    ];

    for (const id of fields) {

        document.getElementById(id).disabled = readOnly;

    }

    document.getElementById("booking-submit").hidden =
        readOnly;

    if (readOnly) {

        availabilityReady = false;
        availabilityRequest++;

    }

}


function closeBooking() {

    document.getElementById("booking-dialog").close();

}

function getLocalDate(now) {

    const year = now.getFullYear();

    const month = String(
        now.getMonth() + 1
    ).padStart(2, "0");

    const day = String(
        now.getDate()
    ).padStart(2, "0");

    return `${year}-${month}-${day}`;

}


function updateCurrentTime() {

    const calendar = document.getElementById("calendar-grid");

    if (!calendar) return;

    const line = document.getElementById("current-time-line");
    const label = document.getElementById("current-time-label");

    const now = new Date();
    const today = getLocalDate(now);

    const selectedDate = calendar.dataset.date;

    const startHour = Number(calendar.dataset.startHour);
    const endHour = Number(calendar.dataset.endHour);
    const hourHeight = Number(calendar.dataset.hourHeight);

    const currentMinutes =
        now.getHours() * 60 +
        now.getMinutes() +
        now.getSeconds() / 60;


    // Linie nur am heutigen Tag anzeigen

    if (
        selectedDate !== today ||
        currentMinutes < startHour * 60 ||
        currentMinutes >= endHour * 60
    ) {
        line.style.display = "none";
        return;
    }


    // Höhe der Raumüberschriften

   const roomColumn =
        calendar.querySelector(".room-column");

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


    // Linie positionieren

    line.style.top = `${top}px`;
    line.style.display = "block";


    // Uhrzeit formatieren

    const hours = String(
        now.getHours()
    ).padStart(2, "0");

    const minutes = String(
        now.getMinutes()
    ).padStart(2, "0");

    label.textContent = `${hours}:${minutes}`;

}


function updatePastSlots() {

    const calendar =
        document.getElementById("calendar-grid");

    if (!calendar) return;

    const selectedDate = calendar.dataset.date;

    const now = new Date();
    const today = getLocalDate(now);

    const currentMinutes =
        now.getHours() * 60 +
        now.getMinutes() +
        now.getSeconds() / 60;

    const slots =
        calendar.querySelectorAll(".hour-slot");

    slots.forEach(slot => {

        const [hours, minutes] =
            slot.dataset.time.split(":").map(Number);

        const slotMinutes =
            hours * 60 + minutes;

        slot.disabled =
            selectedDate < today ||
            (
                selectedDate === today &&
                slotMinutes < currentMinutes
            );

    });

}



function updateCalendar() {

    updateCurrentTime();
    updatePastSlots();

}

// Direkt beim Laden ausführen

updateCalendar();

// Alle 10 Sekunden aktualisieren

setInterval(updateCalendar, 10000);



function updateEndTimeOptions() {

    const start =
        document.getElementById("booking-start");

    const end =
        document.getElementById("booking-end");

    const submit =
        document.getElementById("booking-submit");

    const info =
        document.getElementById("availability-info");

    const title =
        document.getElementById("availability-title");

    const description =
        document.getElementById("availability-description");

    if (!availabilityReady) {
        submit.disabled = true;
        return;
    }


    // Keine freie Startzeit vorhanden

    if (!start.value) {

        end.value = "";
        end.disabled = true;
        submit.disabled = true;

        info.hidden = false;

        title.textContent = "Keine Verfügbarkeit";
        description.textContent =
            "Für diesen Tag sind keine freien Zeiten vorhanden.";

        return;

    }

    end.disabled = false;


    // Nächste Buchung finden

    const nextBooking = roomBookings.find(
        booking => booking.start_time > start.value
    );


    // Maximale Endzeit bestimmen

    const closingTime =
        end.options[end.options.length - 1].value;

    const maxEnd = nextBooking
        ? nextBooking.start_time
        : closingTime;


    // Endzeit-Optionen filtern

    for (const option of end.options) {

        const allowed =
            option.value > start.value &&
            option.value <= maxEnd;

        option.disabled = !allowed;
        option.hidden = !allowed;

    }


    // Ungültige Endzeit automatisch korrigieren

    if (
        !end.value ||
        end.selectedOptions[0]?.disabled
    ) {

        const availableOptions =
            Array.from(end.options).filter(
                option => !option.disabled
            );

        const [h, m] = start.value.split(":").map(Number);
        const preferredEnd = h * 60 + m + 60;

        const preferredOption = availableOptions.find(
            option => {
                const [eh, em] =
                    option.value.split(":").map(Number);

                return eh * 60 + em === preferredEnd;
            }
        );

        end.value = preferredOption?.value ||
            availableOptions[availableOptions.length - 1]?.value ||
            "";

    }


    // Maximale Buchungsdauer berechnen

    const [startH, startM] =
        start.value.split(":").map(Number);

    const [endH, endM] =
        maxEnd.split(":").map(Number);

    const maxDuration =
        (endH * 60 + endM) -
        (startH * 60 + startM);


    // Verfügbarkeit anzeigen

    info.hidden = false;

    title.textContent =
        `Verfügbar bis ${maxEnd} Uhr`;

    description.textContent =
        `Maximal ${maxDuration} Minuten buchbar.`;

    if (nextBooking) {

        description.textContent +=
            " Danach folgt eine weitere Buchung.";

    } else {

        description.textContent +=
            " Danach endet die Öffnungszeit.";

    }

    submit.disabled = !end.value;

}



document.getElementById("booking-start")
    .addEventListener("change", updateEndTimeOptions);



let roomBookings = [];
let availabilityReady = false;
let availabilityRequest = 0;


async function loadAvailability(
    preferredStart = null,
    preferredEnd = null
) {
    const bookingId =
        document.getElementById("booking-id").value;

    const roomId =
        document.getElementById("booking-room").value;

    const date =
        document.getElementById("booking-date").value;

    const submit =
        document.getElementById("booking-submit");

    const requestId = ++availabilityRequest;

    availabilityReady = false;
    submit.disabled = true;

    const info =
        document.getElementById("availability-info");

    info.hidden = false;

    document.getElementById("availability-title")
        .textContent = "Verfügbarkeit wird geprüft …";

    document.getElementById("availability-description")
        .textContent = "";

    try {

        const params = new URLSearchParams({
            room_id: roomId,
            date: date
        });

        if (bookingId) {
            params.set("exclude_id", bookingId);
        }

        const response = await fetch(
            `/api/availability?${params}`,
            { cache: "no-store" }
        );

        if (!response.ok) {
            throw new Error("Verfügbarkeit konnte nicht geladen werden.");
        }

        const data = await response.json();

        // Veraltete Antworten ignorieren
        if (requestId !== availabilityRequest) return;

        roomBookings = data.bookings;
        availabilityReady = true;

        updateStartTimeOptions(preferredStart);
        updateEndTimeOptions();

        if (preferredEnd) {

            const end = document.getElementById("booking-end");

            const validOption = Array.from(end.options).find(
                option =>
                    option.value === preferredEnd &&
                    !option.disabled
            );

            if (validOption) {
                end.value = preferredEnd;
            }

        }
        
    
    } catch (error) {

        if (requestId !== availabilityRequest) return;

        document.getElementById("availability-title")
            .textContent = "Verfügbarkeit nicht abrufbar";

        document.getElementById("availability-description")
            .textContent = "Bitte versuche es erneut.";

    }

}


async function deleteBooking() {

    const bookingId =
        document.getElementById("booking-id").value;

    const errorBox =
        document.getElementById("booking-error");

    const deleteButton =
        document.getElementById("delete-booking-button");

    const submit =
        document.getElementById("booking-submit");

    if (!bookingId) return;


    // Bestätigung einholen

    const confirmed = window.confirm(
        "Möchtest du diese Buchung wirklich löschen?"
    );

    if (!confirmed) return;

    errorBox.hidden = true;
    deleteButton.disabled = true;
    submit.disabled = true;

    try {

        const response = await fetch(
            `/bookings/${bookingId}/delete`,
            { method: "POST" }
        );

        if (response.redirected && response.ok) {

            window.location.href = response.url;
            return;

        }

        if (!response.ok) {

            errorBox.textContent =
                await response.text();

        } else {

            errorBox.textContent =
                "Unerwartete Serverantwort.";

        }

        errorBox.hidden = false;

    } catch (error) {

        errorBox.textContent =
            "Die Buchung konnte nicht gelöscht werden.";

        errorBox.hidden = false;

    } finally {

        deleteButton.disabled = false;

        submit.disabled =
            !availabilityReady ||
            !document.getElementById("booking-start").value ||
            !document.getElementById("booking-end").value;

    }

}


function updateStartTimeOptions(preferredStart = null) {

    const start =
        document.getElementById("booking-start");

    const selectedDate =
        document.getElementById("booking-date").value;

    const now = new Date();
    const today = getLocalDate(now);

    const currentMinutes =
        now.getHours() * 60 +
        now.getMinutes() +
        now.getSeconds() / 60;

    for (const option of start.options) {

        const time = option.value;

        const [hours, minutes] =
            time.split(":").map(Number);

        const timeMinutes = hours * 60 + minutes;


        // Ist die Uhrzeit bereits vergangen?

        const isPast =
            selectedDate < today ||
            (
                selectedDate === today &&
                timeMinutes < currentMinutes
            );


        // Ist der Raum zu dieser Uhrzeit belegt?

        const isOccupied = roomBookings.some(
            booking =>
                booking.start_time <= time &&
                booking.end_time > time
        );

        option.disabled = isPast || isOccupied;
        option.hidden = option.disabled;

    }

    // Angeklickte Uhrzeit bevorzugen

    if (preferredStart) {

        const preferredOption = Array.from(start.options).find(
            option =>
                option.value === preferredStart &&
                !option.disabled
        );

        if (preferredOption) {
            start.value = preferredStart;
            return;
        }
    }


    // Nur bei ungültiger Auswahl eine Alternative suchen

    if (
        !start.value ||
        start.selectedOptions[0]?.disabled
    ) {

        const firstAvailable = Array.from(start.options).find(
            option =>
                !option.disabled &&
                (!preferredStart || option.value >= preferredStart)
        );

        start.value = firstAvailable
            ? firstAvailable.value
            : "";
    }

}

document.getElementById("booking-date")
    .addEventListener("change", () => loadAvailability());

document.getElementById("booking-form")
    .addEventListener("submit", async function(event) {

        event.preventDefault();

        const errorBox =
            document.getElementById("booking-error");

        const submit =
            document.getElementById("booking-submit");

        if (!availabilityReady) return;

        errorBox.hidden = true;
        submit.disabled = true;

        try {

            const response = await fetch("/book", {
                method: "POST",
                body: new FormData(this)
            });


            if (response.redirected && response.ok) {

                window.location.href = response.url;
                return;

            }


            if (!response.ok) {

                if (response.status === 409) {

                    errorBox.textContent =
                        "Dieser Zeitraum wurde inzwischen belegt. Die verfügbaren Zeiten wurden aktualisiert.";

                    await loadAvailability();

                } else if (response.status === 400) {

                    errorBox.textContent =
                        await response.text();

                } else {

                    errorBox.textContent =
                        "Die Buchung konnte nicht gespeichert werden.";

                }

                errorBox.hidden = false;

            } else {

                errorBox.textContent =
                    "Unerwartete Serverantwort.";

                errorBox.hidden = false;

            }

        } catch (error) {

            errorBox.textContent =
                "Verbindungsfehler. Bitte prüfe deine Verbindung.";

            errorBox.hidden = false;

        } finally {

            submit.disabled =
                !availabilityReady ||
                !document.getElementById("booking-start").value ||
                !document.getElementById("booking-end").value;

        }

    });
