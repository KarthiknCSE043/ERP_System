require('dotenv').config();
const db = require('./config/db');

async function runMigrations() {
    console.log('Running V2 migrations...');

    try {
        await db.query('ALTER TABLE products ADD COLUMN mfg_date DATE');
        console.log('Added mfg_date to products');
    } catch(e) { console.log(e.message); }

    try {
        await db.query('ALTER TABLE products ADD COLUMN exp_date DATE');
        console.log('Added exp_date to products');
    } catch(e) { console.log(e.message); }

    try {
        await db.query('ALTER TABLE customers ADD COLUMN email VARCHAR(255)');
        console.log('Added email to customers');
    } catch(e) { console.log(e.message); }

    try {
        await db.query('ALTER TABLE suppliers ADD COLUMN email VARCHAR(255)');
        console.log('Added email to suppliers');
    } catch(e) { console.log(e.message); }

    try {
        await db.query('ALTER TABLE purchases ADD COLUMN status ENUM(\'Pending\', \'Delivered\') DEFAULT \'Pending\'');
        console.log('Added status to purchases');
    } catch(e) { console.log(e.message); }

    console.log('V2 Migrations Complete.');
    process.exit(0);
}

runMigrations();
