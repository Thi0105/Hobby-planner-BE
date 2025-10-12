const nodemailer = require('nodemailer')

const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
        user: {
            user: 'dinhnhatthi0105@gmail.com',
            pass: 'zaqajqyruzgbvgfw'
        }
    }
})

async function sendEmail(to, subject, text) {
    try {
        await transporter.sendMail({
            from: 'dinnhatthi0105@gmail.com',
            to, 
            subject,
            text
        })
        console.log(`Email sent to you`)
    } catch (err) {
        console.log(`Error sending email: `, err)
    }
}

module.exports = sendEmail()