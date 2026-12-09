from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
DB_PATH = BASE_DIR / "rooms.db"

from datetime import date, timedelta, datetime
from flask import Flask, render_template, request, redirect, url_for, jsonify
import sqlite3
import os

from room_catalog import catalog, instruments_by_room

app = Flask(__name__)
app.config['SECRET_KEY'] = os.environ.get('STUDIO_SECRET_KEY')
app.register_blueprint(catalog)

START_HOUR = 8
END_HOUR = 22
HOUR_HEIGHT = 80


def time_to_minutes(time):
    hours, minutes = map(int, time.split(":"))

    return hours * 60 + minutes

def get_db():
    connection = sqlite3.connect(DB_PATH)    
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")

    return connection

# Datenbank erstellen
def init_db():
    connection = get_db()

    connection.execute("PRAGMA foreign_keys = ON")

    connection.execute("""
        CREATE TABLE IF NOT EXISTS rooms (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL UNIQUE,
            capacity INTEGER,
            equipment TEXT
        )
    """)

    connection.execute("""
        CREATE TABLE IF NOT EXISTS bookings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            room_id INTEGER NOT NULL,
            title TEXT NOT NULL,
            date TEXT NOT NULL,
            start_time TEXT NOT NULL,
            end_time TEXT NOT NULL,

            FOREIGN KEY (room_id) REFERENCES rooms(id),

            CHECK (start_time < end_time)
        )
    """)

    connection.commit()
    connection.close()


# Startseite

@app.route("/")
def home():

    connection = get_db()

    today = date.today()
    now = datetime.now()
    current_minutes = now.hour * 60 + now.minute

    try:
        selected_date = date.fromisoformat(
            request.args.get("date", today.isoformat())
        )
    except ValueError:
        selected_date = today

    previous_day = selected_date - timedelta(days=1)
    next_day = selected_date + timedelta(days=1)    
    hours = list(range(START_HOUR, END_HOUR))
    time_options = [
        f"{minute // 60:02d}:{minute % 60:02d}"
        for minute in range(
            START_HOUR * 60,
            END_HOUR * 60 + 1,
            15
        )
    ]
    rooms = connection.execute("""
        SELECT * FROM rooms
        WHERE is_active = 1
        ORDER BY room_type, name
    """).fetchall()

    bookings = connection.execute("""
        SELECT * FROM bookings
        WHERE date = ?
        ORDER BY start_time
    """, (selected_date.isoformat(),)).fetchall()
    room_instruments = instruments_by_room(connection)
    connection.close()

    calendar_bookings = []

    for booking in bookings:

        start = time_to_minutes(booking["start_time"])
        end = time_to_minutes(booking["end_time"])

        # Auf sichtbaren Kalenderbereich begrenzen
        visible_start = max(start, START_HOUR * 60)
        visible_end = min(end, END_HOUR * 60)

        if visible_end <= visible_start:
            continue

        top = (visible_start - START_HOUR * 60) / 60 * HOUR_HEIGHT
        height = (visible_end - visible_start) / 60 * HOUR_HEIGHT

        calendar_bookings.append({
            "id": booking["id"],
            "room_id": booking["room_id"],
            "title": booking["title"],
            "start_time": booking["start_time"],
            "end_time": booking["end_time"],
            "top": top,
            "height": height
        })

    return render_template(
        "index.html",
        rooms=rooms,
        room_instruments=room_instruments,
        bookings=calendar_bookings,
        hours=hours,
        hour_height=HOUR_HEIGHT,
        time_options=time_options,

        today=today.isoformat(),
        selected_date=selected_date.isoformat(),
        previous_day=previous_day.isoformat(),
        next_day=next_day.isoformat(),

        display_date=selected_date.strftime("%d.%m.%Y"),

        current_minutes=current_minutes,
        is_past_day=selected_date < today,
    )   


@app.route("/rooms")
def room_list():
    connection = get_db()

    rooms = connection.execute("""
        SELECT * FROM rooms
        WHERE is_active = 1
        ORDER BY room_type, name
    """).fetchall()

    connection.close()

    return render_template("rooms.html", rooms=rooms)

@app.route("/book", methods=["POST"])
def book():

    booking_id = request.form.get("booking_id", type=int)
    room_id = request.form.get("room_id", type=int)

    title = request.form.get("title", "").strip()
    booking_date = request.form.get("date", "")
    start_time = request.form.get("start_time", "")
    end_time = request.form.get("end_time", "")


    # Eingaben überprüfen

    try:
        day = date.fromisoformat(booking_date)
        start = time_to_minutes(start_time)
        end = time_to_minutes(end_time)

        booking_start = datetime.fromisoformat(
            f"{booking_date}T{start_time}"
        )

        booking_end = datetime.fromisoformat(
            f"{booking_date}T{end_time}"
        )

    except ValueError:
        return "Ungültiges Datum oder Uhrzeit.", 400

    if (
        day.isoformat() != booking_date
        or booking_start.strftime("%H:%M") != start_time
        or booking_end.strftime("%H:%M") != end_time
    ):
        return "Ungültiges Zeitformat.", 400

    if not title:
        return "Bitte einen Titel eingeben.", 400

    if start >= end:
        return "Ungültige Buchungsdauer.", 400

    if start % 15 != 0 or end % 15 != 0:
        return "Bitte im 15-Minuten-Raster buchen.", 400

    if start < START_HOUR * 60 or end > END_HOUR * 60:
        return "Außerhalb der Öffnungszeiten.", 400

    if booking_start < datetime.now():
        return "Buchungen in der Vergangenheit sind nicht erlaubt.", 400


    connection = get_db()

    try:

        connection.execute("BEGIN IMMEDIATE")

        # Existiert der Raum?

        room = connection.execute("""
            SELECT id FROM rooms WHERE id = ?
        """, (room_id,)).fetchone()

        if room is None:
            return "Raum existiert nicht.", 400


        # Bestehende Buchung überprüfen

        if booking_id is not None:

            existing = connection.execute("""
                SELECT * FROM bookings
                WHERE id = ?
            """, (booking_id,)).fetchone()

            if existing is None:
                return "Buchung nicht gefunden.", 404

            original_start = datetime.fromisoformat(
                f"{existing['date']}T{existing['start_time']}"
            )

            if original_start <= datetime.now():
                return "Diese Buchung kann nicht mehr verändert werden.", 400

            if existing["room_id"] != room_id:
                return "Der Raum kann nicht geändert werden.", 400


        # Konfliktprüfung

        conflict = connection.execute("""
            SELECT id FROM bookings
            WHERE room_id = ?
            AND date = ?
            AND start_time < ?
            AND end_time > ?
            AND id != ?
        """, (
            room_id,
            booking_date,
            end_time,
            start_time,
            booking_id if booking_id is not None else -1
        )).fetchone()

        if conflict:
            return "Dieser Raum ist bereits belegt.", 409


        # UPDATE: Bestehende Buchung verändern

        if booking_id is not None:

            connection.execute("""
                UPDATE bookings

                SET title = ?,
                    date = ?,
                    start_time = ?,
                    end_time = ?

                WHERE id = ?
            """, (
                title,
                booking_date,
                start_time,
                end_time,
                booking_id
            ))


        # INSERT: Neue Buchung erstellen

        else:

            connection.execute("""
                INSERT INTO bookings
                (room_id, title, date, start_time, end_time)
                VALUES (?, ?, ?, ?, ?)
            """, (
                room_id,
                title,
                booking_date,
                start_time,
                end_time
            ))

        connection.commit()

    finally:
        connection.close()

    return redirect(url_for("home", date=booking_date))


@app.route("/bookings/<int:booking_id>/delete", methods=["POST"])
def delete_booking(booking_id):

    connection = get_db()

    try:

        connection.execute("BEGIN IMMEDIATE")

        booking = connection.execute("""
            SELECT * FROM bookings
            WHERE id = ?
        """, (booking_id,)).fetchone()

        if booking is None:
            return "Buchung nicht gefunden.", 404

        booking_start = datetime.fromisoformat(
            f"{booking['date']}T{booking['start_time']}"
        )

        if booking_start <= datetime.now():
            return "Diese Buchung kann nicht mehr gelöscht werden.", 400

        booking_date = booking["date"]

        connection.execute("""
            DELETE FROM bookings
            WHERE id = ?
        """, (booking_id,))

        connection.commit()

    finally:
        connection.close()

    return redirect(url_for("home", date=booking_date))



@app.route("/api/availability")
def availability():

    exclude_id = request.args.get("exclude_id", default=-1, type=int)

    room_id = request.args.get("room_id", type=int)
    selected_date = request.args.get("date", "")

    try:
        day = date.fromisoformat(selected_date)
    except ValueError:
        return jsonify({"error": "Ungültiges Datum"}), 400

    connection = get_db()

    room = connection.execute("""
        SELECT id FROM rooms WHERE id = ?
    """, (room_id,)).fetchone()

    if room is None:
        connection.close()
        return jsonify({"error": "Raum nicht gefunden"}), 404

    bookings = connection.execute("""
        SELECT start_time, end_time
        FROM bookings
        WHERE room_id = ?
        AND date = ?
        AND id != ?
        ORDER BY start_time
    """, (room_id, day.isoformat(), exclude_id)).fetchall()

    connection.close()

    return jsonify({
        "room_id": room_id,
        "date": day.isoformat(),
        "bookings": [dict(booking) for booking in bookings],
        "opening_hour": START_HOUR,
        "closing_hour": END_HOUR
    })


# Programm starten
if __name__ == "__main__":
    init_db()
    app.run(debug=True)
