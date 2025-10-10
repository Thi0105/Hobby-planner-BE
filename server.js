const express = require('express')
const cors = require('cors')
const crypto = require('crypto')
const db = require('./database')

const app = express()
const port = 3000

app.use(cors())
app.use(express.json())

// Display all sessions
app.get('/sessions', (req, res) => {
    const sessions = db.prepare('SELECT * FROM sessions ORDER BY date ASC, time ASC').all()
    const fullDetails = sessions.map(session => {
        const going = db.prepare('SELECT name FROM attendees WHERE session_id = ?').all(session.id)
        const names = going.map(a => a.name).join(', ')
        return {...session, name: names}
    })
     
    res.json({sessions: fullDetails})
})

app.get('/sessions/:id/manage', (req, res) => {
    const {id} = req.params
    const sessions = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id)
    
    const going = db.prepare('SELECT name FROM attendees WHERE session_id = ?').all(sessions.id)
    const names = going.map(a => a.name).join(', ')
     
    res.json({...sessions, name: names})
})

// Attendee enroll themselves
app.post('/sessions/:id/go', (req, res) => {
    const {id} = req.params
    const {name} = req.body
    
    if (!name) {
        return res.status(400).json({ error: 'Name is required' })
    }
    
    const code = crypto.randomBytes(4).toString('hex')
    
    const insert = db.prepare('UPDATE sessions SET attendance = attendance +1 WHERE id = ?')
    const update = db.prepare('INSERT INTO attendees(session_id, name, attendance_code) VALUES (?, ?, ?)')
    
    const transaction = db.transaction(() => {
        insert.run(id)
        update.run(id, name, code)
    })
    
    try {
        transaction()
        const updated = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id)
        const attendees = db.prepare('SELECT * FROM attendees WHERE session_id = ?').all(id)
        const names = attendees.map(a => a.name).join(', ')
        updated.attendees = attendees
        updated.name = names
        updated.code = code
        res.json(updated)
    } catch (err) {
        res.status(500).json({error: err.message})
    }
})

// Attendee remove themselves
app.delete('/session/go', (req, res) => {
    console.log('Body received:', req.body)
    const { code } = req.body

    if (!code) return res.status(400).json({ error: 'Attendance code required' });

    try {
        const transaction = db.transaction((code) => {
            const attendee = db.prepare('SELECT session_id FROM attendees WHERE attendance_code = ?').get(code);
            if (!attendee) return null
            db.prepare('DELETE FROM attendees WHERE attendance_code = ?').run(code)
            db.prepare('UPDATE sessions SET attendance = attendance - 1 WHERE id = ? AND attendance > 0').run(attendee.session_id)
            return attendee
        })

        const removed = transaction(code)

        if(!removed) {
            return res.status(404).json({error: 'Attendee not found'})
        }

        res.json({message: 'Attendee removed'})
    } catch (err) {
        res.status(500).json({error: err.message})
    }
})

// Creator delete a session
app.delete('/session/:id/manage', (req, res) => {
    const { id } = req.params
    const { code } = req.body

    try {
        const deleteSession = db.prepare('DELETE FROM sessions WHERE id = ? AND manage_code = ?').run(id, code)
        if (deleteSession.changes === 0) {
            return res.status(404).json({error: 'Session not found or invalid code'})
        }

        res.json({message: 'Session removed'})
    } catch (err) {
        res.status(500).json({error: err.message})
    } 
})

app.get('/session/verify/:code', (req, res) => {
    const { code } = req.params;
    
    const session = db.prepare(
        `SELECT s.id, s.title, s.time, s.capacity, s.attendance, s.description, s.address
        FROM attendees a
        JOIN sessions s ON a.session_id = s.id
        WHERE a.attendance_code = ?`
    ).get(code);

    if (!session) {
        return res.status(404).json({ error: 'Session not found' });
    }

    const attendees = db.prepare('SELECT name FROM attendees WHERE session_id = ?').all(session.id);
    const names = attendees.map(a => a.name).join(', ');

    res.json({ ...session, name: names });
});

// Show modify page 
app.post('/session/verify', (req, res) => {
    const {code} = req.body

    try {
        const manageSession = db.prepare('SELECT * FROM sessions WHERE manage_code = ?').get(code)
    
        if (manageSession) {
            const attendees = db.prepare('SELECT name FROM attendees WHERE session_id = ?').all(manageSession.id)            
            const names = attendees.map(a => a.name).join(', ')

            return res.json({...manageSession, name: names, role : 'creator'})
        }
    
        const session = db.prepare('SELECT s.id, s.title, s.date, s.time, s.capacity, s.attendance, s.description, s.address FROM attendees a JOIN sessions s ON a.session_id = s.id WHERE a.attendance_code = ?').get(code)
    
        if(!session) {
            return res.status(403).json({error: 'Invalid or unknown code'})
        }

        const attendees = db.prepare('SELECT name FROM attendees WHERE session_id = ?').all(session.id);
        const names = attendees.map(a => a.name).join(', ');
    
        res.json({...session, name: names, role: 'attendee'})
    } catch (err) {
        res.status(500).json({error: err.message})
    }
})

app.post('/sessions/create', (req, res) => {
    const {title, date, time, capacity, description, address} = req.body
    const manageCode = crypto.randomBytes(4).toString('hex')

    const result = db.prepare('INSERT INTO sessions(title, date, time, capacity, description, address, manage_code) VALUES (?, ?, ?, ?, ?, ?, ?)').run(title, date, time, capacity, description, address, manageCode)
    const newSession = db.prepare('SELECT * FROM sessions where id = ?').get(result.lastInsertRowid)
    
    const manageUrl = `http://localhost:5173/sessions/${newSession.id}/manage?code=${manageCode}`
    res.json({...newSession, manage_url: manageUrl, manage_code: manageCode})
})

app.put('/session/:id/manage', (req, res) => {
    const { id } = req.params
    const { title, date, time, capacity, address, description } = req.body

    try {
        const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id)
        
        if (!session) {
            return res.status(403).json({ error: 'Session not found or invalid code' })
        }

        db.prepare(`
            UPDATE sessions
            SET title = ?, date = ?, time = ?, capacity = ?, address = ?, description = ?
            WHERE id = ?
        `).run(title, date, time, capacity, address, description, id)

        const updatedSession = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id)
        res.json(updatedSession)
    } catch (err) {
        res.status(500).json({ error: err.message })
    }
})

app.delete('/session/:id/manage/participant', (req, res) => {
    const { name } = req.body;
    const sessionId = req.params.id
 
    try {
        const people = db.prepare('DELETE FROM attendees WHERE session_id = ? AND name = ?').run(sessionId, name);
        if (people.changes === 0) return res.status(404).json({ error: 'Participant not found' });

        const attendees = db.prepare('SELECT * FROM sessions WHERE id = ?').all(sessionId);
        res.json(attendees);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});


app.listen(port, () => console.log('Server running on port ' + port))