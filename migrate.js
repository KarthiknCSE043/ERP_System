const db = require('./config/db');

async function migrate() {
    console.log('Running quick migrations...');
    try {
        await db.query('ALTER TABLE suppliers ADD COLUMN address VARCHAR(255)');
        console.log('Added address to suppliers');
    } catch(e) { console.log(e.message); }
    try {
        await db.query('ALTER TABLE products ADD COLUMN image_url LONGTEXT');
        console.log('Added image_url to products');
    } catch(e) { console.log(e.message); }
    try {
        await db.query('ALTER TABLE customers ADD UNIQUE (phone)');
        console.log('Added unique phone constraint to customers');
    } catch(e) { console.log(e.message); }

    try {
        // Also update schema file for future
        const fs = require('fs');
        let schema = fs.readFileSync('../db/schema.sql', 'utf8');
        if (!schema.includes('address VARCHAR(255)')) {
            schema = schema.replace('contact VARCHAR(255)', 'contact VARCHAR(255),\n    address VARCHAR(255)');
            schema = schema.replace('low_stock_limit INT NOT NULL DEFAULT 10', 'low_stock_limit INT NOT NULL DEFAULT 10,\n    image_url LONGTEXT');
            schema = schema.replace('phone VARCHAR(20)', 'phone VARCHAR(20) UNIQUE');
            fs.writeFileSync('../db/schema.sql', schema);
            console.log('Updated schema.sql');
        }
    } catch(e) { console.log(e.message); }

    process.exit(0);
}

migrate();
