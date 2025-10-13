require('dotenv').config()
const express = require('express')
const cors = require('cors')
const crypto = require('crypto')
const db = require('./database')
const sendEmail = require('./email')

const PORT = process.env.PORT
const FRONTEND_URL = process.env.FRONTEND_URL

const app = express()

app.use(cors({
    origin: '*', // Allows requests from any origin (including the Vite frontend)
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'], // Allows all necessary HTTP methods
    allowedHeaders: ['Content-Type'],

}))
app.use(express.json())

// Display public sessions
app.get('/sessions', (req, res) => {
    const sessions = db.prepare(`SELECT * FROM sessions WHERE type = 'Public' ORDER BY date ASC, time ASC`).all();

    const fullDetails = sessions.map(session => {
        const attendees = db.prepare('SELECT name FROM attendees WHERE session_id = ?').all(session.id);
        return { ...session, attendees, attendance: attendees.length }; 
    });

    res.json({ sessions: fullDetails }); 
});


// Display private session by link
app.get('/session/manage', (req, res) => {
    const { code } = req.query;

    if (!code) return res.status(400).json({ error: "Missing code" });

    try {
        const session = db.prepare('SELECT * FROM sessions WHERE manage_code = ?').get(code);
        if (!session) return res.status(404).json({ error: "Session not found" });

        const attendees = db.prepare('SELECT * FROM attendees WHERE session_id = ?').all(session.id);
        session.attendees = attendees;

        res.json({ session });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// Attendee enroll themselves
app.post('/sessions/:id/go', async (req, res) => {
    const {id} = req.params
    const {name, email} = req.body
    
    if (!name || !email) {
        return res.status(400).json({ error: 'Name and email are required' })
    }
    
    const code = crypto.randomBytes(4).toString('hex')
    
    const insert = db.prepare('UPDATE sessions SET attendance = attendance +1 WHERE id = ?')
    const update = db.prepare('INSERT INTO attendees(session_id, name, email, attendance_code) VALUES (?, ?, ?, ?)')
    
    const transaction = db.transaction(() => {
        insert.run(id)
        update.run(id, name, email, code)
    })
    
    try {
        transaction()
        const updated = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id)
        const attendees = db.prepare('SELECT * FROM attendees WHERE session_id = ?').all(id)
        const names = attendees.map(a => a.name).join(', ')
        updated.attendees = attendees
        updated.name = names
        updated.code = code

        await sendEmail(
            email,
            `Joined Session: ${updated.title}!`,
            `Hi ${name}\n\nYou can use this code to remove yourself: ${code}`
        )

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

    try {
        const deleteSession = db.prepare('DELETE FROM sessions WHERE id = ?').run(id)
        if (deleteSession.changes === 0) {
            return res.status(404).json({error: 'Session not found or invalid code'})
        }

        res.json({message: 'Session removed'})
    } catch (err) {
        res.status(500).json({error: err.message})
    } 
})

// Verify secret code then show modify page 
app.post('/session/verify', (req, res) => {
    const {code} = req.body

    try {
        const manageSession = db.prepare('SELECT * FROM sessions WHERE manage_code = ?').get(code)
    
        if (manageSession) {
            const attendees = db.prepare('SELECT name FROM attendees WHERE session_id = ?').all(manageSession.id)            
            const names = attendees.map(a => a.name).join(', ')

            return res.json({...manageSession, name: names, role : 'creator'})
        }
    
        const session = db.prepare('SELECT s.id, s.type, s.title, s.date, s.time, s.capacity, s.attendance, s.description, s.address FROM attendees a JOIN sessions s ON a.session_id = s.id WHERE a.attendance_code = ?').get(code)
    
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

// Create a session
app.post('/sessions/create', async (req, res) => {
    const {email, type, title, date, time, capacity, description, address} = req.body
    const manageCode = crypto.randomBytes(4).toString('hex')

    try {
        const result = db.prepare('INSERT INTO sessions (email, type, title, date, time, capacity, description, address, manage_code) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(email, type, title, date, time, capacity, description, address, manageCode)
        const newSession = db.prepare('SELECT * FROM sessions WHERE id = ?').get(result.lastInsertRowid)
        const manageUrl = `${FRONTEND_URL}/sessions/${newSession.id}/manage?code=${manageCode}`;

        await sendEmail(
            email,
            `Your session "${title}" has been created!`,
            `Hi,\n\nYour session has been successfully created.\n\nManagement Code: ${manageCode}\n Send this link to invite your friends: ${manageUrl}`
        ) 

        res.json({
            ...newSession,
            manageUrl: manageUrl,
            manageCode: manageCode,
            message: `${type.charAt(0).toUpperCase() + type.slice(1)} session created successfully`
        })

    } catch (err) {
        console.error('Error creating session:', err);
        res.status(500).json({error: err.message})
    }
})

// Update session details
app.put('/session/:id/manage', (req, res) => {
    const { id } = req.params
    const { type, title, date, time, capacity, address, description } = req.body

    try {
        const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id)
        
        if (!session) {
            return res.status(403).json({ error: 'Session not found or invalid code' })
        }

        db.prepare(`
            UPDATE sessions
            SET type = ?, title = ?, date = ?, time = ?, capacity = ?, address = ?, description = ?
            WHERE id = ?
        `).run(type, title, date, time, capacity, address, description, id)

        const updatedSession = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id)
        res.json(updatedSession)
    } catch (err) {
        res.status(500).json({ error: err.message })
    }
})

// Creator remove attendee
app.delete('/session/:id/manage/participant', (req, res) => {
    const { name } = req.body;
    const sessionId = req.params.id;

    try {
        // Remove participant
        const people = db.prepare('DELETE FROM attendees WHERE session_id = ? AND name = ?').run(sessionId, name);
        if (people.changes === 0) return res.status(404).json({ error: 'Participant not found' });

        // Decrement attendance in sessions table
        db.prepare('UPDATE sessions SET attendance = attendance - 1 WHERE id = ?').run(sessionId);

        // Fetch updated session details including attendees
        const session = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId);
        const attendees = db.prepare('SELECT * FROM attendees WHERE session_id = ?').all(sessionId);

        res.json({ ...session, attendees });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});



app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});