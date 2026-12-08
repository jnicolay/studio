"""Reproduzierbare DEMO-Ausstattung für Studio; keine echten Inventardaten."""
from contextlib import closing
from datetime import datetime
import random
import sqlite3
from collections import Counter
from room_catalog import DB_PATH, connect, migrate

DEMO = 'STUDIO TESTDATEN – fiktive Ausstattung'
SPECIAL = {'Großer Saal', 'Kleiner Saal', 'Opernstudio'}

def main():
    if not DB_PATH.exists():
        raise SystemExit('rooms.db fehlt.')
    backup = DB_PATH.with_name('rooms_before_demo_' + datetime.now().strftime('%Y%m%d_%H%M%S_%f') + '.db')
    with closing(connect()) as source, closing(sqlite3.connect(backup)) as target:
        source.backup(target)
    migrate()
    rng = random.Random(42)
    with closing(connect()) as db, db:
        db.execute('BEGIN IMMEDIATE')
        rooms = db.execute('SELECT id,name,floor FROM rooms WHERE is_active=1 ORDER BY name').fetchall()
        by_name = {r['name']: r['id'] for r in rooms}
        if not SPECIAL | {'A001'} <= by_name.keys():
            raise RuntimeError('Bitte zuerst die neue Raumliste einrichten.')
        normal = [r['id'] for r in rooms if r['name'] not in SPECIAL]
        halls = sorted(by_name[n] for n in SPECIAL)
        floor2 = [r['id'] for r in rooms if r['floor']==2 and r['id'] in normal]
        floor4 = [r['id'] for r in rooms if r['floor']==4 and r['id'] in normal]
        if len(rooms)!=145 or len(floor2)<12 or len(floor4)<24:
            raise RuntimeError('Erwartet: 145 aktive Räume mit korrekt erfassten Etagen.')
        plan = {}
        def assign(name, ids):
            plan[name] = set(ids)
        grand = set(halls + rng.sample(normal, 44-len(halls)))
        # Jeder Raum erhält mindestens ein Tasteninstrument; 130 Klaviere insgesamt.
        piano = set(by_name.values()) - grand
        piano.update(rng.sample(sorted(grand), 130-len(piano)))
        assign('Klavier', piano)
        assign('Flügel', grand)
        assign('Orgel', halls + rng.sample(normal, 3))
        assign('Synthesizer', [by_name['A001']])
        assign('Cembalo', rng.sample(floor2, 12))
        percussion_rooms = rng.sample(floor4, 24)
        assign('Schlagzeug', percussion_rooms[:12])
        assign('Marimba', percussion_rooms[12:])
        for name, count in [('Keyboard',20),('Cello',15),('Kontrabass',6),('Harfe',4),('Percussion',8)]:
            assign(name, rng.sample(normal,count))
        # Nur eigene Testeinträge ersetzen. Echte/manuell gepflegte Daten bleiben erhalten.
        db.execute('DELETE FROM room_instruments WHERE notes=?',(DEMO,))
        types = {r['name']:r['id'] for r in db.execute('SELECT id,name FROM instruments')}
        for name, ids in plan.items():
            db.executemany('INSERT OR IGNORE INTO room_instruments(room_id,instrument_id,quantity,notes) VALUES (?,?,1,?)', [(rid,types[name],DEMO) for rid in sorted(ids)])
        counts = db.execute('''SELECT i.name, COUNT(*) AS n FROM room_instruments ri JOIN instruments i ON i.id=ri.instrument_id JOIN rooms r ON r.id=ri.room_id WHERE r.is_active=1 GROUP BY i.name ORDER BY i.name''').fetchall()
        print('Aktive Räume:',len(rooms))
        for row in counts: print(row['name'],row['n'])
    print('Backup:', backup.name)

if __name__ == '__main__':
    main()
