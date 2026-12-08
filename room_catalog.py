"""Studio: Raumkatalog und Instrumentenverwaltung (SQLite)."""
from pathlib import Path
from contextlib import closing
import sqlite3
import os
import hmac
import secrets
from flask import Blueprint, render_template, request, abort, redirect, url_for, session, current_app
from werkzeug.security import check_password_hash

DB_PATH = Path(__file__).resolve().parent / 'rooms.db'
catalog = Blueprint('catalog', __name__)
INSTRUMENTS = [('Flügel','grand'), ('Klavier','piano'), ('Keyboard','keyboard'), ('Digitalpiano','keyboard'), ('Cello','strings'), ('Kontrabass','strings'), ('Percussion','drum'), ('Schlagzeug','drum'), ('Orgel','organ'), ('Cembalo','keyboard'), ('Harfe','strings'), ('Synthesizer','keyboard'), ('Vibraphon','drum'), ('Marimba','drum'), ('Pauken','drum'), ('Live-Elektronik','wave')]


def connect():
    db = sqlite3.connect(DB_PATH, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute('PRAGMA foreign_keys = ON')
    return db


def migrate():
    """Nur ergänzen: Raum-IDs, Buchungen und Alt-Ausstattung bleiben erhalten."""
    with closing(connect()) as db, db:
        db.execute('BEGIN IMMEDIATE')
        cols = {r[1] for r in db.execute('PRAGMA table_info(rooms)')}
        if not {'id','name','capacity','equipment'} <= cols:
            raise RuntimeError('Erwartete Studio-Tabelle rooms fehlt.')
        for name, definition in {'building':'TEXT','floor':'INTEGER','size_sqm':'REAL','description':'TEXT','is_active':'INTEGER NOT NULL DEFAULT 1','is_bookable':'INTEGER NOT NULL DEFAULT 1','room_type':"TEXT NOT NULL DEFAULT 'standard'",'lock_reason':'TEXT'}.items():
            if name not in cols:
                db.execute(f'ALTER TABLE rooms ADD COLUMN {name} {definition}')
        db.execute('CREATE TABLE IF NOT EXISTS instruments (id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, icon TEXT NOT NULL)')
        db.execute('''CREATE TABLE IF NOT EXISTS room_instruments (
            room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
            instrument_id INTEGER NOT NULL REFERENCES instruments(id),
            quantity INTEGER NOT NULL DEFAULT 1 CHECK(quantity > 0),
            manufacturer TEXT, model TEXT, notes TEXT,
            PRIMARY KEY(room_id, instrument_id))''')
        db.executemany('INSERT OR IGNORE INTO instruments(name,icon) VALUES (?,?)', INSTRUMENTS)


def admin_allowed():
    """Später durch serverseitige Rollenprüfung ersetzen. Standard: gesperrt.
    Übergangsweise separates Admin-Passwort als Hash aus der Serverumgebung.
    """
    return bool(current_app.secret_key and os.environ.get('STUDIO_ADMIN_HASH') and session.get('catalog_admin') == hashlib_fingerprint())


def hashlib_fingerprint():
    import hashlib
    return hashlib.sha256(os.environ.get('STUDIO_ADMIN_HASH','').encode()).hexdigest()


def csrf_token():
    if not session.get('catalog_csrf'):
        session['catalog_csrf'] = secrets.token_hex(32)
    return session['catalog_csrf']


def verify_csrf():
    if not current_app.secret_key or not hmac.compare_digest(session.get('catalog_csrf',''), request.form.get('csrf','')) or not session.get('catalog_csrf'):
        abort(403)


@catalog.route('/room-admin/login', methods=['GET','POST'])
def admin_login():
    if not current_app.secret_key or not os.environ.get('STUDIO_ADMIN_HASH'):
        abort(503, 'Raumverwaltung noch nicht eingerichtet.')
    error = None
    if request.method == 'POST':
        verify_csrf()
        if check_password_hash(os.environ['STUDIO_ADMIN_HASH'], request.form.get('password','')):
            session.pop('catalog_csrf',None)
            session['catalog_admin'] = hashlib_fingerprint()
            return redirect(url_for('catalog.list_rooms'))
        error = 'Passwort ungültig.'
    return render_template('studio_room_catalog.html', mode='login', csrf=csrf_token(), error=error, admin=False)


@catalog.post('/room-admin/logout')
def admin_logout():
    verify_csrf()
    session.pop('catalog_admin',None)
    session.pop('catalog_csrf',None)
    return redirect(url_for('catalog.list_rooms'))


def instruments_by_room(db):
    result = {}
    for r in db.execute('''SELECT ri.*, i.name, i.icon FROM room_instruments ri JOIN instruments i ON i.id=ri.instrument_id ORDER BY i.name'''):
        result.setdefault(r['room_id'], []).append(r)
    return result


@catalog.get('/room-catalog')
def list_rooms():
    q = request.args.get('q','').strip().casefold()
    building = request.args.get('building','')
    floor = request.args.get('floor','')
    instrument = request.args.get('instrument','',type=str)
    with closing(connect()) as db:
        rooms = db.execute('SELECT * FROM rooms WHERE is_active=1 ORDER BY room_type,name').fetchall()
        assigned = instruments_by_room(db)
        types = db.execute('SELECT * FROM instruments ORDER BY name').fetchall()
    rooms = [r for r in rooms if (not building or (r['room_type']=='special' if building=='special' else r['building']==building)) and (not floor or str(r['floor'])==floor) and (not instrument or any(str(i['instrument_id'])==instrument for i in assigned.get(r['id'],[]))) and (not q or q in ' '.join([r['name'],r['equipment'] or '',*[i['name'] for i in assigned.get(r['id'],[])]]).casefold())]
    admin = admin_allowed()
    return render_template('studio_room_catalog.html', mode='list', rooms=rooms, assigned=assigned, types=types, q=request.args.get('q',''), building=building, floor=floor, instrument=instrument, admin=admin, csrf=csrf_token() if admin else '')


def get_room(db, room_id):
    r = db.execute('SELECT * FROM rooms WHERE id=? AND is_active=1',(room_id,)).fetchone()
    if r is None: abort(404)
    return r


@catalog.get('/room-catalog/<int:room_id>')
def detail(room_id):
    with closing(connect()) as db:
        room = get_room(db,room_id)
        assigned = instruments_by_room(db).get(room_id,[])
        types = db.execute('SELECT * FROM instruments ORDER BY name').fetchall()
    admin = admin_allowed()
    return render_template('studio_room_catalog.html', mode='detail', room=room, assigned=assigned, types=types, admin=admin, csrf=csrf_token() if admin else '')


@catalog.post('/room-catalog/<int:room_id>/edit')
def edit(room_id):
    if not admin_allowed(): abort(403)
    verify_csrf()
    def number(key, cast):
        raw = request.form.get(key,'').strip()
        if not raw: return None
        try:
            val = cast(raw)
            if not 0 < val <= 100000: raise ValueError()
            return val
        except ValueError: abort(400, 'Ungültige Raumgröße oder Kapazität.')
    size = number('size_sqm',float)
    capacity = number('capacity',int)
    with closing(connect()) as db, db:
        get_room(db,room_id)
        db.execute('UPDATE rooms SET size_sqm=?, capacity=?, equipment=?, description=? WHERE id=?',(size,capacity,request.form.get('equipment','').strip()[:3000],request.form.get('description','').strip()[:3000],room_id))
    return redirect(url_for('catalog.detail',room_id=room_id))


@catalog.post('/room-catalog/<int:room_id>/instrument')
def save_instrument(room_id):
    if not admin_allowed(): abort(403)
    verify_csrf()
    iid = request.form.get('instrument_id',type=int)
    action = request.form.get('action')
    with closing(connect()) as db, db:
        get_room(db,room_id)
        if not db.execute('SELECT id FROM instruments WHERE id=?',(iid,)).fetchone(): abort(400,'Instrument unbekannt.')
        if action == 'remove':
            db.execute('DELETE FROM room_instruments WHERE room_id=? AND instrument_id=?',(room_id,iid))
        elif action == 'save':
            qty = request.form.get('quantity',type=int)
            if qty is None or not 1<=qty<=1000: abort(400,'Ungültige Anzahl.')
            db.execute('''INSERT INTO room_instruments(room_id,instrument_id,quantity,manufacturer,model,notes) VALUES (?,?,?,?,?,?)
                ON CONFLICT(room_id,instrument_id) DO UPDATE SET quantity=excluded.quantity,manufacturer=excluded.manufacturer,model=excluded.model,notes=excluded.notes''',(room_id,iid,qty,*[request.form.get(k,'').strip()[:500] for k in ('manufacturer','model','notes')]))
        else: abort(400)
    return redirect(url_for('catalog.detail',room_id=room_id))


@catalog.post('/room-admin/instrument-type')
def add_type():
    if not admin_allowed(): abort(403)
    verify_csrf()
    name = request.form.get('name','').strip()
    icon = request.form.get('icon','music')
    if not name or len(name)>80 or icon not in {i[1] for i in INSTRUMENTS}|{'music'}: abort(400)
    with closing(connect()) as db, db:
        db.execute('INSERT OR IGNORE INTO instruments(name,icon) VALUES (?,?)',(name,icon))
    return redirect(url_for('catalog.list_rooms'))


if __name__ == '__main__':
    if not DB_PATH.exists(): raise SystemExit('rooms.db fehlt. Bitte zuerst die Studio-Datenbank initialisieren.')
    backup = DB_PATH.with_name('rooms_catalog_backup.db')
    if not backup.exists():
        with closing(connect()) as source, closing(sqlite3.connect(backup)) as target:
            source.backup(target)
    migrate()
    print('Raumkatalog eingerichtet; bestehende Buchungen erhalten.')
