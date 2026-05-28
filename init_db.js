const mysql = require('mysql2/promise');
const fs = require('fs');
const path = require('path');

async function init() {
    try {
        const connection = await mysql.createConnection({ 
            host: 'localhost', 
            user: 'root', 
            password: '', 
            multipleStatements: true 
        });
        
        const schemaPath = path.join(__dirname, '../db/schema.sql');
        const schema = fs.readFileSync(schemaPath, 'utf8');
        
        console.log('Running schema.sql...');
        await connection.query(schema);
        console.log('Database initialized successfully!');
        
        process.exit(0);
    } catch (err) {
        console.error('Error initializing database:', err);
        process.exit(1);
    }
}

init();
