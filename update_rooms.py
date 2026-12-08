
from pathlib import Path
from datetime import datetime
import sqlite3


# ==================================================
# DATENBANK
# ==================================================

BASE_DIR = Path(__file__).resolve().parent
DB_PATH = BASE_DIR / "rooms.db"

if not DB_PATH.exists():
    raise FileNotFoundError("rooms.db wurde nicht gefunden.")

connection = sqlite3.connect(DB_PATH)
connection.execute("PRAGMA foreign_keys = ON")


# ==================================================
# SICHERHEITSKOPIE
# ==================================================

backup_path = BASE_DIR / (
    "rooms_backup_"
    + datetime.now().strftime("%Y%m%d_%H%M%S")
    + ".db"
)

with sqlite3.connect(backup_path) as backup:
    connection.backup(backup)

print("Backup erstellt:", backup_path.name)


# ==================================================
# RAUMLISTE GENERIEREN
# ==================================================

rooms = []


def add_rooms(building, start, end):

    for number in range(start, end + 1):

        rooms.append({
            "name": f"{building}{number:03d}",
            "building": building,
            "floor": number // 100,
            "room_type": "standard"
        })


# Gebäude A

add_rooms("A", 1, 5)
add_rooms("A", 101, 113)
add_rooms("A", 201, 228)
add_rooms("A", 301, 338)
add_rooms("A", 401, 438)


# Gebäude B

add_rooms("B", 1, 4)
add_rooms("B", 11, 23)
add_rooms("B", 201, 203)


# Sonderräume

for name in [
    "Großer Saal",
    "Kleiner Saal",
    "Opernstudio"
]:

    rooms.append({
        "name": name,
        "building": None,
        "floor": None,
        "room_type": "special"
    })


# ==================================================
# DATENBANKSTRUKTUR ERWEITERN
# ==================================================

columns = {
    row[1]
    for row in connection.execute(
        "PRAGMA table_info(rooms)"
    )
}

new_columns = {

    "building": "TEXT",

    "floor": "INTEGER",

    "room_type":
        "TEXT NOT NULL DEFAULT 'standard'",

    "is_active":
        "INTEGER NOT NULL DEFAULT 1",

    "is_bookable":
        "INTEGER NOT NULL DEFAULT 1",

    "size_sqm": "REAL",

    "description": "TEXT",

    "lock_reason": "TEXT"

}


try:

    connection.execute("BEGIN IMMEDIATE")

    # Nur fehlende Spalten ergänzen

    for column, definition in new_columns.items():

        if column not in columns:

            connection.execute(
                f"ALTER TABLE rooms "
                f"ADD COLUMN {column} {definition}"
            )


    # ==================================================
    # RAUMLISTE AKTUALISIEREN
    # ==================================================

    # Nicht mehr gelistete Räume deaktivieren,
    # aber wegen bestehender Buchungen nicht löschen.

    names = [room["name"] for room in rooms]

    placeholders = ",".join("?" for _ in names)

    connection.execute(
        f"""
        UPDATE rooms
        SET is_active = 0
        WHERE name NOT IN ({placeholders})
        """,
        names
    )


    # Bestehende Räume aktualisieren.
    # Neue Räume hinzufügen.

    for room in rooms:

        connection.execute("""
            INSERT INTO rooms (
                name,
                building,
                floor,
                room_type,
                is_active
            )
            VALUES (?, ?, ?, ?, 1)

            ON CONFLICT(name) DO UPDATE SET

                building = excluded.building,
                floor = excluded.floor,
                room_type = excluded.room_type,
                is_active = 1

        """, (
            room["name"],
            room["building"],
            room["floor"],
            room["room_type"]
        ))


    connection.commit()

    print(f"{len(rooms)} Räume eingerichtet.")


except Exception:

    connection.rollback()
    raise


finally:

    connection.close()
