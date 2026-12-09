/* STUDIO. — Kalender und Buchungsverwaltung
 * 01 Zeit und Raumdaten | 02 Kalender & Filter | 03 Dialog & Verfügbarkeit
 * 04 Speichern / Löschen | 05 Initialisierung
 * Verbindliche Rechte und Konfliktprüfung bleiben im Flask-Backend.
 */
"use strict";

// 01 · Zeit, Raumdaten und gemeinsamer Zustand
const $ = id => document.getElementById(id);
const field = name => $("booking-" + name);
const STEP = 15;
const CLOCK_INTERVAL = 10000;
const READ_TIMEOUT = 12000;
const WRITE_TIMEOUT = 25000;
let calendar = null;
let roomIndex = new Map();
let timeButtons = [];
let opening = 0;
let closing = 0;
let hourHeight = 80;
let lastCutoff = null;
let visibleRoomCount = -1;
let previewSurface = null;
let roomBookings = [];
let availabilityReady = false;
let availabilityRequest = 0;
let availabilityController = null;
let dialogMode = "create";
let activeBookingId = "";
let originalStart = null;
let busy = false;
let uncertainWrite = false;
let initialized = false;

function timeToMinutes(time) {
    if (typeof time !== "string" || !/^\d{2}:\d{2}$/.test(time)) return NaN;
    const [h, m] = time.split(":").map(Number);
    return h >= 0 && h <= 24 && m >= 0 && m < 60 && (h !== 24 || m === 0) ? h * 60 + m : NaN;
}
function minutesToTime(minutes) {
    return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}
function getLocalDate(now = new Date()) {
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}
function nowMinutes(now = new Date()) {
    return now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60 + now.getMilliseconds() / 60000;
}
// Ein Slot muss in der Zukunft beginnen; vergangene Tage sind vollständig gesperrt.
function firstBookableMinute(day, now = new Date()) {
    const today = getLocalDate(now);
    if (!day || day < today) return closing;
    if (day > today) return opening;
    return Math.min(closing, Math.max(opening, (Math.floor(nowMinutes(now) / STEP) + 1) * STEP));
}
function overlaps(start, end, booking) {
    return booking.start < end && booking.end > start;
}
function interval(start, end) {
    const a = timeToMinutes(start), b = timeToMinutes(end);
    return Number.isFinite(a) && Number.isFinite(b) && a < b ? {start:a, end:b} : null;
}
function setText(element, value) {
    if (element && element.textContent !== value) element.textContent = value;
}
function setHidden(element, value) {
    if (element && element.hidden !== value) element.hidden = value;
}
function indexRooms() {
    const headings = new Map(Array.from(calendar.querySelectorAll(".room-heading"), h => [h.dataset.roomId, h]));
    const names = new Set();
    for (const column of calendar.querySelectorAll(".room-column")) {
        let instruments = [];
        try {
            instruments = JSON.parse(column.dataset.instruments || "[]");
            if (!Array.isArray(instruments)) instruments = [];
        } catch { instruments = []; }
        instruments = instruments.filter(name => typeof name === "string" && name.trim());
        instruments.forEach(name => names.add(name));
        const bookings = Array.from(column.querySelectorAll(".booking"), b => interval(b.dataset.start, b.dataset.end)).filter(Boolean);
        bookings.sort((a,b) => a.start-b.start);
        roomIndex.set(column.dataset.roomId, {
            column, heading: headings.get(column.dataset.roomId), surface: column.querySelector(".room-surface"),
            name: column.dataset.name, bookable: column.dataset.bookable !== "0", instruments: new Set(instruments), bookings
        });
    }
    const select = $("instrument-filter");
    for (const name of Array.from(names).sort((a,b) => a.localeCompare(b,"de"))) select.add(new Option(name,name));
    if (!names.size) select.title = "In der Datenbank sind noch keine Instrumentenzuordnungen vorhanden.";
    timeButtons = Array.from(calendar.querySelectorAll(".time-filter-button"));
}

// 02 · Kalender: ein interaktives Raster pro Raum, ein gemeinsamer Timer
function updateCurrentTime(now = new Date()) {
    if (!calendar) return;
    const line = $("current-time-line"), label = $("current-time-label");
    const minute = nowMinutes(now);
    const show = !calendar.hidden && calendar.dataset.date === getLocalDate(now) && minute >= opening && minute < closing;
    setHidden(line, !show);
    if (!show) return;
    // Feste Rastermaße aus dem Template; kein offsetHeight/Layout-Read nötig.
    line.style.top = `calc(var(--calendar-header-height, 64px) + ${(minute-opening)*hourHeight/60}px)`;
    setText(label, minutesToTime(Math.floor(minute)));
}
function updatePastSlots(now = new Date()) {
    if (!calendar) return false;
    const cutoff = firstBookableMinute(calendar.dataset.date, now);
    if (cutoff === lastCutoff) return false;
    lastCutoff = cutoff;
    calendar.style.setProperty("--past-height", `${100 * (cutoff-opening)/(closing-opening)}%`);
    for (const room of roomIndex.values()) {
        const disabled = !room.bookable || cutoff >= closing;
        if (room.surface.disabled !== disabled) room.surface.disabled = disabled;
    }
    clearPreview();
    return true;
}
function updateCalendar() {
    if (!calendar || document.hidden) return;
    const now = new Date();
    const boundaryChanged = updatePastSlots(now);
    if (boundaryChanged && $("only-free-rooms").checked) applyCalendarFilters(now);
    else updateCurrentTime(now);
    // Offener Dialog: abgelaufene Startzeiten nur beim Viertelstundenwechsel prüfen.
    if (boundaryChanged && $("booking-dialog").open && availabilityReady && dialogMode !== "view" && !busy) {
        if (dialogMode === "edit" && originalStart && originalStart <= now) {
            availabilityReady = false;
            showError("Diese Buchung hat inzwischen begonnen. Bitte Dialog schließen und Kalender neu laden.");
            syncControls();
        } else {
            updateStartTimeOptions(field("start").value);
            updateEndTimeOptions(field("end").value);
        }
    }
}
function isRoomAvailable(room, start, duration, now = new Date()) {
    if (!room.bookable || !Number.isFinite(start) || !Number.isFinite(duration) || duration < STEP || start < firstBookableMinute(calendar.dataset.date, now) || start < opening || start+duration > closing) return false;
    return !room.bookings.some(b => overlaps(start,start+duration,b));
}
function applyCalendarFilters(now = new Date()) {
    if (!calendar) return;
    const instrument = $("instrument-filter").value;
    const onlyFree = $("only-free-rooms").checked;
    const time = $("availability-filter-time").value;
    const duration = Number($("availability-filter-duration").value);
    const start = timeToMinutes(time);
    let count = 0;
    clearPreview();
    for (const room of roomIndex.values()) {
        const visible = (!instrument || room.instruments.has(instrument)) && (!onlyFree || isRoomAvailable(room,start,duration,now));
        setHidden(room.column,!visible);
        setHidden(room.heading,!visible);
        if (visible) count++;
    }
    if (visibleRoomCount !== count) {
        visibleRoomCount = count;
        calendar.style.setProperty("--room-count",String(Math.max(1,count)));
        setHidden(calendar,count===0);
        setHidden($("no-matching-rooms"),count!==0);
        setText($("room-filter-count"),`${count} von ${roomIndex.size} Räumen`);
    }
    for (const button of timeButtons) {
        const active = onlyFree && button.dataset.time === time;
        button.classList.toggle("active-time-filter",active);
        button.setAttribute("aria-pressed",String(active));
    }
    updateCurrentTime(now);
}
function resetCalendarFilters() {
    $("instrument-filter").value = "";
    $("availability-filter-time").value = "";
    $("availability-filter-duration").value = "60";
    $("only-free-rooms").checked = false;
    applyCalendarFilters();
}
function chooseFilterTime() {
    const select = $("availability-filter-time");
    if (select.value) return;
    const minimum = firstBookableMinute(calendar.dataset.date);
    const options = Array.from(select.options).filter(o=>o.value);
    select.value = options.find(o=>timeToMinutes(o.value)>=minimum)?.value || options.at(-1)?.value || "";
}
function toggleTimeFilter(time) {
    const checkbox = $("only-free-rooms"), select = $("availability-filter-time");
    const active = checkbox.checked && select.value === time;
    checkbox.checked = !active;
    select.value = active ? "" : time;
    applyCalendarFilters();
}
// Mausposition in exakte Viertelstunde umrechnen. Nur ein Rechteck wird gelesen.
function minuteAtPointer(surface,event) {
    const rect = surface.getBoundingClientRect();
    if (!rect.height || event.clientY < rect.top || event.clientY >= rect.bottom) return NaN;
    return opening + Math.min((closing-opening)/STEP-1,Math.floor((event.clientY-rect.top)/rect.height*(closing-opening)/STEP))*STEP;
}
function clearPreview(surface = previewSurface) {
    if (surface) {
        surface.removeAttribute("data-preview");
        surface.removeAttribute("data-preview-label");
        surface.style.removeProperty("--preview-top");
        if (surface === previewSurface) previewSurface = null;
    }
}
function showPreview(surface,minute) {
    const room = roomIndex.get(surface.closest(".room-column").dataset.roomId);
    if (!room || !isRoomAvailable(room,minute,STEP)) { clearPreview(); clearPreview(surface); return false; }
    if (previewSurface !== surface) clearPreview();
    const label = minutesToTime(minute);
    if (surface.dataset.previewLabel !== label) {
        surface.style.setProperty("--preview-top",`${(minute-opening)*hourHeight/60}px`);
        surface.dataset.previewLabel = label;
        surface.dataset.preview = "true";
    }
    previewSurface = surface;
    return true;
}
function keyboardMinute(surface) {
    const room = roomIndex.get(surface.closest(".room-column").dataset.roomId);
    if (!room) return NaN;
    const chosen = Number(surface.dataset.keyboardMinute);
    if (surface.dataset.keyboardMinute && isRoomAvailable(room,chosen,STEP)) return chosen;
    const filterTime = timeToMinutes($("availability-filter-time").value);
    if (isRoomAvailable(room,filterTime,STEP)) return filterTime;
    for (let minute=firstBookableMinute(calendar.dataset.date);minute<closing;minute+=STEP) if (isRoomAvailable(room,minute,STEP)) return minute;
    return NaN;
}
function openSurfaceBooking(surface,minute) {
    const roomId = surface.closest(".room-column").dataset.roomId, room = roomIndex.get(roomId);
    if (!room || !isRoomAvailable(room,minute,STEP)) return;
    openBooking({dataset:{room:roomId,name:room.name,time:minutesToTime(minute)}});
}
function onCalendarClick(event) {
    const booking = event.target.closest(".booking");
    if (booking) { openEditBooking(booking); return; }
    const time = event.target.closest(".time-filter-button");
    if (time) { toggleTimeFilter(time.dataset.time); return; }
    const surface = event.target.closest(".room-surface");
    if (!surface || surface.disabled) return;
    openSurfaceBooking(surface,event.detail===0 ? keyboardMinute(surface) : minuteAtPointer(surface,event));
}
function onCalendarKey(event) {
    const surface = event.target.closest(".room-surface");
    if (!surface || surface.disabled || !["ArrowUp","ArrowDown","Home","End"].includes(event.key)) return;
    event.preventDefault();
    const room = roomIndex.get(surface.closest(".room-column").dataset.roomId);
    const current = keyboardMinute(surface);
    const direction = ["ArrowUp","End"].includes(event.key) ? -1 : 1;
    let candidate = event.key==="Home" ? firstBookableMinute(calendar.dataset.date) : event.key==="End" ? closing-STEP : Number.isFinite(current) ? current+direction*STEP : firstBookableMinute(calendar.dataset.date);
    for (;candidate>=opening && candidate<closing;candidate+=direction*STEP) {
        if (!isRoomAvailable(room,candidate,STEP)) continue;
        surface.dataset.keyboardMinute=String(candidate);
        surface.setAttribute("aria-label",`Termin in ${room.name} um ${minutesToTime(candidate)} Uhr auswählen`);
        showPreview(surface,candidate);
        // Tastaturwahl bei langen Spalten sichtbar halten, ohne die ganze Spalte zu scrollen.
        const rect=surface.getBoundingClientRect(), wrapper=calendar.parentElement;
        const viewport=wrapper.getBoundingClientRect(), y=rect.top+(candidate-opening)*hourHeight/60;
        const header=room.heading.getBoundingClientRect().height;
        if(y<viewport.top+header) wrapper.scrollTop-=viewport.top+header-y;
        else if(y+hourHeight/4>viewport.bottom) wrapper.scrollTop+=y+hourHeight/4-viewport.bottom;
        break;
    }
}

// 03 · Buchungsdialog: Zustand, Ausstattung, Verfügbarkeit
function showError(message="") {
    setText(field("error"),message);
    setHidden(field("error"),!message);
}
function clearError() { showError(); }
function isValidOption(select,value=select.value) {
    return !!value && Array.from(select.options).some(option=>option.value===value&&!option.disabled);
}
function resetTimeOptions() {
    for (const select of [field("start"),field("end")]) for (const option of select.options) {option.disabled=false;option.hidden=false;}
}
function syncControls() {
    const readOnly=dialogMode==="view";
    const hasStart=Array.from(field("start").options).some(o=>!o.disabled);
    field("title").disabled=readOnly||busy;
    field("date").disabled=readOnly||busy;
    field("start").disabled=readOnly||busy||!availabilityReady||!hasStart;
    field("end").disabled=readOnly||busy||!availabilityReady||!isValidOption(field("start"));
    field("submit").hidden=readOnly;
    field("submit").disabled=readOnly||busy||uncertainWrite||!availabilityReady||!field("title").value||!field("date").value||!isValidOption(field("start"))||!isValidOption(field("end"))||field("start").value>=field("end").value;
    $("delete-booking-button").hidden=dialogMode!=="edit";
    $("delete-booking-button").disabled=busy||uncertainWrite||(originalStart!==null && originalStart<=new Date());
    field("close").disabled=busy;
}
function cancelAvailability() {
    availabilityRequest++;
    availabilityController?.abort();
    availabilityController=null;
    availabilityReady=false;
}
function prepareDialog(mode,id="") {
    cancelAvailability();
    roomBookings=[]; dialogMode=mode; activeBookingId=String(id); originalStart=null; uncertainWrite=false;
    resetTimeOptions();
    field("title").querySelectorAll('[data-legacy="true"]').forEach(o=>o.remove());
    field("id").value=activeBookingId;
    field("mode").value=mode;
    setText($("dialog-title"),mode==="create"?"Neue Buchung":mode==="edit"?"Buchung bearbeiten":"Buchungsdetails");
    setText(field("submit"),mode==="edit"?"Änderungen speichern":"Buchung bestätigen");
    setHidden($("availability-info"),true);
    clearError();
    syncControls();
}
function updateBookingRoomDetails(roomId) {
    const room=roomIndex.get(String(roomId)), details=field("room-details");
    if (!room) { setHidden(details,true); return; }
    const instruments=field("room-instruments");
    const fragment=document.createDocumentFragment();
    for (const symbol of room.heading?.querySelectorAll(".calendar-instrument")||[]) {
        const item=document.createElement("span"); item.className="booking-instrument";
        const copy=symbol.cloneNode(true);
        copy.setAttribute("aria-hidden","true");
        item.appendChild(copy);
        const text=document.createElement("span");
        const count=Number(symbol.dataset.quantity);
        const model=[symbol.dataset.manufacturer,symbol.dataset.model].filter(Boolean).join(" ");
        text.textContent=`${count>1?count+" × ":""}${symbol.dataset.instrument||symbol.title}${model?" · "+model:""}`;
        item.appendChild(text); fragment.appendChild(item);
    }
    instruments.replaceChildren(fragment);
    if (!instruments.children.length) setText(instruments,"Keine Instrumente erfasst");
    const data=room.column.dataset, metrics=[];
    if (data.size && data.size!=="None") metrics.push(`${data.size} m²`);
    if (data.capacity && data.capacity!=="None") metrics.push(`${data.capacity} Personen`);
    setText(field("room-metrics"),metrics.join(" · ")); setHidden(field("room-metrics"),!metrics.length);
    const equipment=data.equipment && data.equipment!=="None" ? data.equipment : "";
    setText(field("room-equipment"),equipment); setHidden(field("room-equipment"),!equipment);
    field("room-detail-link").href=data.detailUrl;
    setHidden(details,false);
}
function openBooking(element) {
    if (busy||$("booking-dialog").open||element.disabled) return;
    const {room,name,time}=element.dataset, minute=timeToMinutes(time), data=roomIndex.get(String(room));
    if (!data || !isRoomAvailable(data,minute,STEP)) return;
    prepareDialog("create");
    field("room").value=room; field("room-name").value=name;
    updateBookingRoomDetails(room);
    field("date").min=getLocalDate(); field("date").value=calendar.dataset.date;
    field("title").value="Probe";
    field("start").value=time;
    const end=minutesToTime(Math.min(closing,minute+60)); field("end").value=end;
    $("booking-dialog").showModal();
    loadAvailability(time,end);
}
function openEditBooking(element) {
    if (busy||$("booking-dialog").open) return;
    const booking=element.dataset;
    if (!/^[1-9]\d*$/.test(booking.id||"")) {console.error("Ungültige Buchungs-ID",booking.id);return;}
    const start=new Date(`${booking.date}T${booking.start}:00`), past=start<=new Date();
    prepareDialog(past?"view":"edit",booking.id); originalStart=start;
    field("room").value=booking.room; field("room-name").value=booking.name;
    updateBookingRoomDetails(booking.room);
    const titles=field("title");
    if (!Array.from(titles.options).some(o=>o.value===booking.title)) {const option=new Option(booking.title,booking.title);option.dataset.legacy="true";titles.add(option);}
    titles.value=booking.title;
    field("date").min=past?"":getLocalDate(); field("date").value=booking.date;
    field("start").value=booking.start; field("end").value=booking.end;
    $("booking-dialog").showModal();
    syncControls();
    if (!past) loadAvailability(booking.start,booking.end);
}
function closeBooking() {if(!busy&&$("booking-dialog").open) $("booking-dialog").close();}
function resetDialogState() {
    cancelAvailability(); roomBookings=[]; activeBookingId=""; dialogMode="create"; originalStart=null; uncertainWrite=false; clearError();
}
function updateStartTimeOptions(preferredStart=field("start").value) {
    const start=field("start"), day=field("date").value;
    const cutoff=firstBookableMinute(day), endTimes=new Set(Array.from(field("end").options,o=>o.value));
    for (const option of start.options) {
        const minute=timeToMinutes(option.value);
        const blocked=!Number.isFinite(minute)||minute<cutoff||minute+STEP>closing||!endTimes.has(minutesToTime(minute+STEP))||roomBookings.some(b=>overlaps(minute,minute+STEP,b));
        option.disabled=blocked;option.hidden=blocked;
    }
    // Angefragte Startzeit nie stillschweigend verschieben.
    start.value=isValidOption(start,preferredStart)?preferredStart:"";
    if(!start.value&&preferredStart&&Array.from(start.options).some(o=>!o.disabled)) showError("Die gewählte Startzeit ist nicht mehr frei. Bitte wähle eine andere Uhrzeit.");
}
function updateEndTimeOptions(preferredEnd=field("end").value) {
    if (!availabilityReady||dialogMode==="view") {syncControls();return;}
    const start=field("start"), end=field("end"), info=$("availability-info");
    const title=$("availability-title"), description=$("availability-description");
    setHidden(info,false);
    if(!isValidOption(start)) {
        for(const option of end.options){option.disabled=true;option.hidden=true;}
        end.value="";
        const any=Array.from(start.options).some(o=>!o.disabled);
        setText(title,any?"Bitte Startzeit auswählen":"Keine Verfügbarkeit");
        setText(description,any?"Die maximale Dauer wird danach angezeigt.":"Für diesen Tag sind keine freien Viertelstunden vorhanden.");
        syncControls();return;
    }
    const begin=timeToMinutes(start.value);
    const next=roomBookings.find(b=>b.start>begin);
    const limit=Math.min(closing,next?next.start:closing);
    const valid=[];
    for(const option of end.options) {
        const minute=timeToMinutes(option.value);
        const allowed=Number.isFinite(minute)&&minute>begin&&minute<=limit&&!roomBookings.some(b=>overlaps(begin,minute,b));
        option.disabled=!allowed;option.hidden=!allowed;
        if(allowed) valid.push(option.value);
    }
    end.value=valid.includes(preferredEnd)?preferredEnd:valid.filter(t=>timeToMinutes(t)<=begin+60).at(-1)||valid[0]||"";
    const last=valid.at(-1);
    setText(title,last?`Verfügbar bis ${minutesToTime(limit)} Uhr`:"Keine Verfügbarkeit");
    setText(description,last?`Maximal ${timeToMinutes(last)-begin} Minuten buchbar. ${next&&next.start<=closing?"Danach folgt eine weitere Buchung.":"Danach endet die Öffnungszeit."}`:"Bitte eine andere Startzeit wählen.");
    syncControls();
}
async function loadAvailability(preferredStart=field("start").value,preferredEnd=field("end").value) {
    if (dialogMode==="view") return;
    cancelAvailability();
    const requestId=availabilityRequest, controller=new AbortController(); availabilityController=controller;
    const day=field("date").value;
    syncControls();setHidden($("availability-info"),false);
    if(!day||!field("date").checkValidity()) {
        setText($("availability-title"),"Bitte gültiges Datum wählen");setText($("availability-description"),"");availabilityController=null;return;
    }
    setText($("availability-title"),"Verfügbarkeit wird geprüft …");setText($("availability-description"),"");
    const timeout=setTimeout(()=>controller.abort(),READ_TIMEOUT);
    try {
        const params=new URLSearchParams({room_id:field("room").value,date:day});
        if(dialogMode==="edit") params.set("exclude_id",activeBookingId);
        const response=await fetch(`/api/availability?${params}`,{cache:"no-store",signal:controller.signal});
        if(!response.ok) throw new Error(`API-Fehler ${response.status}`);
        const data=await response.json();
        if(requestId!==availabilityRequest||!$("booking-dialog").open) return;
        if(!Array.isArray(data.bookings)) throw new Error("Ungültige API-Antwort");
        const parsed=data.bookings.map(b=>interval(b.start_time,b.end_time));
        if(parsed.some(b=>!b)) throw new Error("Ungültige Buchungszeiten in API-Antwort");
        roomBookings=parsed.sort((a,b)=>a.start-b.start);
        availabilityReady=true;resetTimeOptions();
        updateStartTimeOptions(preferredStart);updateEndTimeOptions(preferredEnd);
    } catch(error) {
        if(requestId!==availabilityRequest) return;
        availabilityReady=false;
        setText($("availability-title"),"Verfügbarkeit nicht abrufbar");
        setText($("availability-description"),"Bitte Datum ändern oder Dialog erneut öffnen.");
        console.error(error);syncControls();
    } finally {clearTimeout(timeout);if(availabilityController===controller)availabilityController=null;}
}

// 04 · Schreibzugriffe: Zeitlimit, Konfliktbehandlung, kein automatischer Retry
async function postWithTimeout(url,options={}) {
    const controller=new AbortController(), timeout=setTimeout(()=>controller.abort(),WRITE_TIMEOUT);
    try {
        const response=await fetch(url,{...options,method:"POST",signal:controller.signal});
        // Auch das Lesen einer Fehlermeldung unterliegt dem Zeitlimit.
        const errorText=response.ok?"":await response.text();
        return {ok:response.ok,redirected:response.redirected,url:response.url,status:response.status,errorText};
    } finally {clearTimeout(timeout);}
}
async function saveBooking(event) {
    event.preventDefault();
    if(busy||uncertainWrite||!availabilityReady||dialogMode==="view")return;
    if(dialogMode==="edit"&&!/^[1-9]\d*$/.test(activeBookingId)) {showError("Buchungs-ID fehlt. Bearbeitung abgebrochen.");return;}
    clearError();
    if(!field("form").reportValidity())return;
    const start=field("start").value,end=field("end").value;
    if(!isValidOption(field("start"),start)||!isValidOption(field("end"),end)||start>=end||timeToMinutes(start)<firstBookableMinute(field("date").value)) {showError("Bitte wähle einen gültigen zukünftigen Zeitraum.");return;}
    const data=new FormData(event.currentTarget);
    data.set("booking_id",dialogMode==="edit"?activeBookingId:"");data.set("mode",dialogMode);
    busy=true;syncControls();
    try {
        const response=await postWithTimeout(field("form").action,{body:data});
        if(response.redirected&&response.ok){window.location.assign(response.url);return;}
        if(response.status===409){await loadAvailability(start,end);showError("Dieser Zeitraum ist inzwischen belegt. Bitte prüfe die aktualisierten Zeiten.");}
        else if(!response.ok)showError(response.errorText||`Fehler ${response.status}`);
        else {uncertainWrite=true;showError("Unerwartete Serverantwort. Bitte Kalender neu laden und Buchung prüfen.");}
    } catch(error) {console.error(error);uncertainWrite=true;showError("Verbindung unterbrochen oder Zeitlimit erreicht. Buchung möglicherweise gespeichert: Bitte Kalender vor einem erneuten Versuch neu laden.");}
    finally {busy=false;syncControls();}
}
async function deleteBooking() {
    if(busy||uncertainWrite||dialogMode!=="edit"||!/^\d+$/.test(activeBookingId)||originalStart<=new Date())return;
    if(!window.confirm("Möchtest du diese Buchung wirklich löschen?"))return;
    busy=true;clearError();syncControls();
    try {
        const response=await postWithTimeout(`/bookings/${encodeURIComponent(activeBookingId)}/delete`);
        if(response.redirected&&response.ok){window.location.assign(response.url);return;}
        if(!response.ok)showError(response.errorText||`Fehler ${response.status}`);
        else {uncertainWrite=true;showError("Unerwartete Serverantwort. Bitte Kalender neu laden.");}
    } catch(error) {console.error(error);uncertainWrite=true;showError("Verbindung unterbrochen. Bitte Kalender neu laden und prüfen, ob die Buchung gelöscht wurde.");}
    finally {busy=false;syncControls();}
}

// 05 · Einmalige Initialisierung und zentrale Events
function initStudio() {
    if(initialized)return;
    calendar=$("calendar-grid"); if(!calendar)return;
    const required=["instrument-filter","availability-filter-time","availability-filter-duration","only-free-rooms","reset-calendar-filters","room-filter-count","no-matching-rooms","current-time-line","current-time-label","booking-dialog","booking-form","booking-id","booking-mode","booking-room","booking-room-name","booking-title","booking-date","booking-start","booking-end","booking-submit","booking-close","booking-error","dialog-title","delete-booking-button","availability-info","availability-title","availability-description","booking-room-details","booking-room-instruments","booking-room-metrics","booking-room-equipment","booking-room-detail-link"];
    const missing=required.filter(id=>!$(id));
    if(missing.length){console.error("Studio: fehlende HTML-Elemente",missing);return;}
    opening=Number(calendar.dataset.startHour)*60;closing=Number(calendar.dataset.endHour)*60;hourHeight=Number(calendar.dataset.hourHeight);
    if(!Number.isFinite(opening)||!Number.isFinite(closing)||opening>=closing||!(hourHeight>0)){console.error("Studio: ungültige Kalendermaße");return;}
    initialized=true;indexRooms();
    // Event Delegation: keine eigenen Listener für Tausende Slots.
    calendar.addEventListener("click",onCalendarClick);
    calendar.addEventListener("keydown",onCalendarKey);
    calendar.addEventListener("pointermove",event=>{
        const surface=event.target.closest(".room-surface");
        if(event.pointerType==="touch"||!surface||surface.disabled){clearPreview();return;}
        showPreview(surface,minuteAtPointer(surface,event));
    },{passive:true});
    calendar.addEventListener("pointerleave",()=>clearPreview());
    calendar.addEventListener("focusin",event=>{
        const surface=event.target.closest(".room-surface");
        if(surface&&!surface.disabled&&surface.matches(":focus-visible")) {
            const minute=keyboardMinute(surface);
            if(Number.isFinite(minute)){surface.dataset.keyboardMinute=String(minute);surface.setAttribute("aria-label",`Termin in ${surface.closest(".room-column").dataset.name} um ${minutesToTime(minute)} Uhr auswählen`);showPreview(surface,minute);}
        }
    });
    calendar.addEventListener("focusout",event=>{if(event.target.matches(".room-surface"))clearPreview(event.target);});
    $("instrument-filter").addEventListener("change",()=>applyCalendarFilters());
    $("availability-filter-duration").addEventListener("change",()=>applyCalendarFilters());
    $("availability-filter-time").addEventListener("change",()=>{$("only-free-rooms").checked=!!$("availability-filter-time").value;applyCalendarFilters();});
    $("only-free-rooms").addEventListener("change",()=>{if($("only-free-rooms").checked)chooseFilterTime();applyCalendarFilters();});
    $("reset-calendar-filters").addEventListener("click",resetCalendarFilters);
    const dialog=$("booking-dialog");
    field("date").addEventListener("change",()=>{clearError();loadAvailability();});
    field("start").addEventListener("change",()=>{clearError();updateEndTimeOptions();});
    field("end").addEventListener("change",syncControls);
    field("title").addEventListener("change",syncControls);
    field("form").addEventListener("submit",saveBooking);
    field("close").addEventListener("click",closeBooking);
    $("delete-booking-button").addEventListener("click",deleteBooking);
    dialog.addEventListener("cancel",event=>{if(busy)event.preventDefault();});
    dialog.addEventListener("close",resetDialogState);
    updatePastSlots();applyCalendarFilters();
    // Keine Netzwerkabfrage: Linie alle 10 s, sonst nur bei neuem Zeitfenster arbeiten.
    setInterval(updateCalendar,CLOCK_INTERVAL);
    document.addEventListener("visibilitychange",()=>{if(!document.hidden)updateCalendar();});
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",initStudio,{once:true});
else initStudio();
