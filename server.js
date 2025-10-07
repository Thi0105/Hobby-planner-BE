const express = require('express')
const cors = require('cors')
const crypto = require('crypto')
const db = require('./database')

const app = express()
const port = 3000

app.use(cors())
app.use(express.json())

app.get('/sessions', (req, res) => {
    const sessions = db.prepare('SELECT * FROM sessions ORDER BY date ASC, time ASC').all()
    const going = db.prepare('SELECT * FROM attendees').all()
    res.json({sessions: sessions, going: going})
})

app.post('/sessions/:id/go', (req, res) => {
    const {id} = req.params
    const {name} = req.body
    
    if (!name) {
        return res.status(400).json({ error: 'Name is required' })
    }

    const code = crypto.randomBytes(4).toString('hex')
    console.log("Generated code: ", code)
    
    const insert = db.prepare('UPDATE sessions SET attendance = attendance +1 WHERE id = ?')
    const update = db.prepare('INSERT INTO attendees(session_id, people, code) VALUES (?, ?, ?)')
    
    const transaction = db.transaction(() => {
        insert.run(id)
        update.run(id, name, code)
    })

    try {
        transaction()
        const updated = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id)
        const attendees = db.prepare('SELECT * FROM attendees WHERE session_id = ?').all(id)
        const names = attendees.map(a => a.people).join(', ')
        updated.attendees = attendees
        updated.people = names
        updated.code = code
        res.json(updated)
    } catch (err) {
        res.status(500).json({error: err.message})
    }
})

app.post('/sessions/create', (req, res) => {
    const {title, date, time, capacity, description, address} = req.body
    const result = db.prepare('INSERT INTO sessions(title, date, time, capacity, description, address) VALUES (?, ?, ?, ?, ?, ?)').run(title, date, time, capacity, description, address)
    const newSession = db.prepare('SELECT * FROM sessions where id = ?').get(result.lastInsertRowid)
    res.json(newSession)
})

app.listen(port, () => console.log('Server running on port ' + port))