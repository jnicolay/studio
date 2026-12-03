import sqlite3

connection = sqlite3.connect("rooms.db")

rooms = [
    ("A101", 2, "Klavier"),
    ("A102", 4, "Flügel"),
    ("A103", 1, "Klavier"),
    ("B201", 8, "Live-Elektronik"),
    ("B202", 20, "Ensemble"),
    ("C301", 50, "Konzertsaal")
]

connection.executemany("""
    INSERT OR IGNORE INTO rooms
    (name, capacity, equipment)
    VALUES (?, ?, ?)
""", rooms)


from datetime import date

connection.execute("PRAGMA foreign_keys = ON")

today = date.today().isoformat()

bookings = [
    ("A101", "Klavierprobe", today, "09:00", "10:30"),
    ("A101", "Unterricht", today, "12:00", "13:00"),
    ("A102", "Üben", today, "10:00", "11:00"),
    ("B201", "Live-Elektronik", today, "11:30", "14:00"),
    ("B202", "Ensembleprobe", today, "15:00", "17:00")
]

for room_name, title, day, start, end in bookings:

    room = connection.execute(
        "SELECT id FROM rooms WHERE name = ?",
        (room_name,)
    ).fetchone()

    if room is not None:

        connection.execute("""
            INSERT INTO bookings
            (room_id, title, date, start_time, end_time)
            SELECT ?, ?, ?, ?, ?
            WHERE NOT EXISTS (
                SELECT 1 FROM bookings
                WHERE room_id = ?
                AND date = ?
                AND start_time = ?
                AND end_time = ?
            )
        """, (
            room[0], title, day, start, end,
            room[0], day, start, end
        ))

connection.commit()
connection.close()