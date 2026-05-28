const express = require('express');
const cors = require('cors');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const cron = require('node-cron');
const nodemailer = require('nodemailer');
const db = require('./config/db');
const PDFDocument = require('pdfkit');
const fs = require('fs');
const path = require('path');

require('dotenv').config();

const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASS
    }
});

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));
app.use('/receipts', express.static(path.join(__dirname, 'public/receipts')));

const JWT_SECRET = process.env.JWT_SECRET || 'supersecretkey_for_erp_system';

// Middleware for auth
const authenticateToken = (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (token == null) return res.sendStatus(401);
    jwt.verify(token, JWT_SECRET, (err, user) => {
        if (err) return res.sendStatus(403);
        req.user = user;
        next();
    });
};

// ======================= AUTHENTICATION =======================

// User Creation (Helper endpoint to initialize a user)
app.post('/register', async (req, res) => {
    try {
        const { username, password } = req.body;
        const hashedPassword = await bcrypt.hash(password, 10);
        await db.query('INSERT INTO users (username, password) VALUES (?, ?)', [username, hashedPassword]);
        res.json({ message: 'User registered successfully' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/login', async (req, res) => {
    try {
        const { username, password } = req.body;
        const [users] = await db.query('SELECT * FROM users WHERE username = ?', [username]);
        if (users.length === 0) return res.status(401).json({ error: 'Invalid credentials' });

        const user = users[0];
        const match = await bcrypt.compare(password, user.password);
        if (!match) return res.status(401).json({ error: 'Invalid credentials' });

        const token = jwt.sign({ user_id: user.user_id, username: user.username }, JWT_SECRET, { expiresIn: '24h' });
        res.json({ token, message: 'Login successful' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ======================= DASHBOARD =======================

app.get('/dashboard', authenticateToken, async (req, res) => {
    try {
        const [salesRes] = await db.query('SELECT SUM(total_amount) as total_sales FROM sales');
        const totalSales = salesRes[0].total_sales || 0;

        const [profitRes] = await db.query(`
            SELECT SUM((p.selling_price - p.purchase_price) * s.quantity) as total_profit
            FROM sales s
            JOIN products p ON s.product_id = p.product_id
        `);
        const totalProfit = profitRes[0].total_profit || 0;

        const [stockRes] = await db.query('SELECT COUNT(*) as low_stock_count FROM products WHERE quantity <= low_stock_limit');
        const lowStockCount = stockRes[0].low_stock_count || 0;
        
        const [lowStockItems] = await db.query('SELECT name, quantity, low_stock_limit FROM products WHERE quantity <= low_stock_limit');

        const [expiredProducts] = await db.query('SELECT name, exp_date FROM products WHERE exp_date IS NOT NULL AND exp_date <= CURRENT_DATE()');

        const [creditRes] = await db.query("SELECT SUM(amount) as pending_credits FROM credits WHERE status = 'Pending'");
        const pendingCredits = creditRes[0].pending_credits || 0;

        const [trendingProducts] = await db.query(`
            SELECT p.name, SUM(s.quantity) as total_sold
            FROM sales s
            JOIN products p ON s.product_id = p.product_id
            GROUP BY s.product_id
            ORDER BY total_sold DESC
            LIMIT 5
        `);

        res.json({
            total_sales: parseFloat(totalSales),
            total_profit: parseFloat(totalProfit),
            low_stock_count: parseInt(lowStockCount),
            low_stock_items: lowStockItems,
            expired_products: expiredProducts,
            trending_products: trendingProducts,
            pending_credits: parseFloat(pendingCredits)
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ======================= PRODUCTS =======================

app.get('/get-products', authenticateToken, async (req, res) => {
    try {
        const [rows] = await db.query('SELECT * FROM products');
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/add-product', authenticateToken, async (req, res) => {
    try {
        const { name, purchase_price, selling_price, quantity, low_stock_limit, image_url, mfg_date, exp_date } = req.body;
        await db.query(`
            INSERT INTO products (name, purchase_price, selling_price, quantity, low_stock_limit, image_url, mfg_date, exp_date) 
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `, [name, purchase_price, selling_price, quantity || 0, low_stock_limit || 10, image_url || null, mfg_date || null, exp_date || null]);
        res.status(201).json({ message: 'Product added successfully' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/edit-product/:id', authenticateToken, async (req, res) => {
    try {
        const { id } = req.params;
        const { name, purchase_price, selling_price, quantity, low_stock_limit, image_url, mfg_date, exp_date } = req.body;
        await db.query(`
            UPDATE products 
            SET name=?, purchase_price=?, selling_price=?, quantity=?, low_stock_limit=?, image_url=?, mfg_date=?, exp_date=? 
            WHERE product_id=?
        `, [name, purchase_price, selling_price, quantity, low_stock_limit, image_url, mfg_date || null, exp_date || null, id]);
        res.json({ message: 'Product updated successfully' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/delete-product/:id', authenticateToken, async (req, res) => {
    try {
        await db.query('DELETE FROM products WHERE product_id = ?', [req.params.id]);
        res.json({ message: 'Product deleted' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ======================= SUPPLIERS & PURCHASES =======================

app.get('/get-suppliers', authenticateToken, async (req, res) => {
    try {
        const [rows] = await db.query('SELECT * FROM suppliers');
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/add-supplier', authenticateToken, async (req, res) => {
    try {
        const { name, contact, address, email } = req.body;
        await db.query('INSERT INTO suppliers (name, contact, address, email) VALUES (?, ?, ?, ?)', [name, contact, address || null, email || null]);
        res.status(201).json({ message: 'Supplier added' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/get-supplier-products/:id', authenticateToken, async (req, res) => {
    try {
        const [rows] = await db.query(`
            SELECT p.product_id, p.name, p.image_url, pu.purchase_id, pu.quantity, pu.cost, pu.status, pu.date 
            FROM purchases pu 
            JOIN products p ON pu.product_id = p.product_id 
            WHERE pu.supplier_id = ?
            ORDER BY pu.date DESC
        `, [req.params.id]);
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/send-purchase-order', authenticateToken, async (req, res) => {
    const connection = await db.getConnection();
    try {
        const { supplier_id, items } = req.body;
        if (!items || items.length === 0) return res.status(400).json({ error: 'No items provided' });

        await connection.beginTransaction();
        const [supplier] = await connection.query('SELECT name, email FROM suppliers WHERE supplier_id = ?', [supplier_id]);
        if (supplier.length === 0) throw new Error('Supplier not found');

        let emailContent = `Hello ${supplier[0].name},\n\nWe would like to place an order for the following items:\n\n`;

        for (let item of items) {
            await connection.query('INSERT INTO purchases (supplier_id, product_id, quantity, cost, status) VALUES (?, ?, ?, ?, "Pending")', 
                [supplier_id, item.product_id, item.quantity, item.cost]);
            const [prod] = await connection.query('SELECT name FROM products WHERE product_id = ?', [item.product_id]);
            emailContent += `- ${prod[0].name}: ${item.quantity} units\n`;
        }
        
        emailContent += `\nPlease let us know when this can be fulfilled.\n\nThank you,\nEzhil Enterprises`;

        if (supplier[0].email) {
            try {
                await transporter.sendMail({
                    from: process.env.EMAIL_USER,
                    to: supplier[0].email,
                    subject: 'New Purchase Order - Ezhil Enterprises',
                    text: emailContent
                });
            } catch(e) { console.error('PO Email failed to send:', e); }
        }

        await connection.commit();
        res.status(201).json({ message: 'Purchase Order sent successfully' });
    } catch (err) {
        await connection.rollback();
        res.status(500).json({ error: err.message });
    } finally {
        connection.release();
    }
});

app.put('/mark-delivered/:purchase_id', authenticateToken, async (req, res) => {
    const connection = await db.getConnection();
    try {
        const { purchase_id } = req.params;
        await connection.beginTransaction();
        
        const [purchases] = await connection.query('SELECT product_id, quantity, status FROM purchases WHERE purchase_id = ?', [purchase_id]);
        if (purchases.length === 0) throw new Error('Purchase order not found');
        if (purchases[0].status === 'Delivered') throw new Error('Already marked delivered');

        await connection.query('UPDATE purchases SET status = "Delivered" WHERE purchase_id = ?', [purchase_id]);
        await connection.query('UPDATE products SET quantity = quantity + ? WHERE product_id = ?', [purchases[0].quantity, purchases[0].product_id]);
        
        await connection.commit();
        res.json({ message: 'Order marked delivered and stock updated' });
    } catch (err) {
        await connection.rollback();
        res.status(500).json({ error: err.message });
    } finally {
        connection.release();
    }
});

// ======================= POS BILLING =======================

app.post('/bill', authenticateToken, async (req, res) => {
    const connection = await db.getConnection();
    try {
        await connection.beginTransaction();
        const payments = req.body.items; 
        let total_bill = 0;
        
        for (let item of payments) {
            const [products] = await connection.query('SELECT selling_price, quantity FROM products WHERE product_id = ?', [item.product_id]);
            if (products.length === 0) throw new Error(`Product ${item.product_id} not found`);
            if (products[0].quantity < item.quantity) throw new Error(`Insufficient stock for product ${item.product_id}`);
            
            const itemTotal = products[0].selling_price * item.quantity;
            total_bill += itemTotal;
            
            await connection.query('INSERT INTO sales (product_id, quantity, total_amount) VALUES (?, ?, ?)', [item.product_id, item.quantity, itemTotal]);
            await connection.query('UPDATE products SET quantity = quantity - ? WHERE product_id = ?', [item.quantity, item.product_id]);
        }
        
        await connection.commit();
        res.json({ message: 'Bill processed successfully', total_bill });
    } catch (err) {
        await connection.rollback();
        res.status(500).json({ error: err.message });
    } finally {
        connection.release();
    }
});

app.post('/generate-bill', authenticateToken, async (req, res) => {
    try {
        const { customer_name, phone, email, items, total, payment_type } = req.body;
        
        const fileName = `bill_${Date.now()}.pdf`;
        const filePath = path.join(__dirname, 'public', 'receipts', fileName);
        
        const doc = new PDFDocument({ margin: 50 });
        const writeStream = fs.createWriteStream(filePath);
        doc.pipe(writeStream);
        
        // Header
        doc.fontSize(20).font('Helvetica-Bold').text('Ezhil Enterprises', { align: 'center' });
        doc.fontSize(10).font('Helvetica').text('7/1, Kandampalayam,', { align: 'center' });
        doc.text('Konur (PO),', { align: 'center' });
        doc.text('Namakkal (TK & DT)', { align: 'center' });
        doc.text('Tamil Nadu - 637207.', { align: 'center' });
        doc.text('phone : +91 9786703034', { align: 'center' });
        doc.moveDown();
        
        doc.fontSize(14).font('Helvetica-Bold').text('TAX INVOICE', { align: 'center' });
        doc.moveDown();
        
        // Bill Details
        doc.fontSize(10).font('Helvetica');
        doc.text(`Date: ${new Date().toLocaleString()}`);
        doc.text(`Payment Type: ${payment_type.toUpperCase()}`);
        doc.moveDown();
        
        // Customer Details
        doc.font('Helvetica-Bold').text('Customer Details:');
        doc.font('Helvetica').text(`Name: ${customer_name}`);
        doc.text(`Phone: ${phone}`);
        if (email) doc.text(`Email: ${email}`);
        doc.moveDown();
        
        // Items Table Header
        doc.font('Helvetica-Bold');
        doc.text('Item', 50, doc.y, { continued: true });
        doc.text('Qty', 300, doc.y, { continued: true });
        doc.text('Price', 380, doc.y, { continued: true });
        doc.text('Total', 460, doc.y);
        
        doc.moveTo(50, doc.y + 5).lineTo(550, doc.y + 5).stroke();
        doc.moveDown(0.5);
        
        // Items
        doc.font('Helvetica');
        for (let item of items) {
            const lineY = doc.y;
            doc.text(item.name, 50, lineY, { width: 240 });
            doc.text(item.quantity.toString(), 300, lineY);
            doc.text(`Rs.${item.price}`, 380, lineY);
            doc.text(`Rs.${item.total}`, 460, lineY);
        }
        
        doc.moveDown();
        doc.moveTo(50, doc.y).lineTo(550, doc.y).stroke();
        doc.moveDown();
        
        // Total
        doc.font('Helvetica-Bold').fontSize(14);
        doc.text('Grand Total:', 300, doc.y, { continued: true });
        doc.text(`Rs.${total}`, 460, doc.y);
        doc.moveDown(2);
        
        // Footer
        doc.font('Helvetica-Oblique').fontSize(10).text('Thank you for your purchase!', { align: 'center' });
        
        doc.end();
        
        writeStream.on('finish', async () => {
            if (email) {
                try {
                    await transporter.sendMail({
                        from: process.env.EMAIL_USER,
                        to: email,
                        subject: 'Your Invoice from Ezhil Enterprises',
                        text: `Hello ${customer_name},\n\nThank you for your purchase. Please find your invoice attached.\n\nTotal Amount: Rs.${total}\nPayment Status: ${payment_type.toUpperCase()}\n\nBest Regards,\nEzhil Enterprises`,
                        attachments: [{ filename: fileName, path: filePath }]
                    });
                } catch(e) { console.error('Failed to email PDF:', e); }
            }
            res.json({ message: 'Bill generated', url: `http://localhost:5000/receipts/${fileName}` });
        });
        
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ======================= CREDIT SYSTEM =======================

app.post('/add-customer', authenticateToken, async (req, res) => {
    try {
        const { name, phone, email } = req.body;
        const [existing] = await db.query('SELECT customer_id FROM customers WHERE phone = ?', [phone]);
        if (existing.length > 0) {
            return res.json({ customer_id: existing[0].customer_id, message: 'Customer already exists' });
        }
        const [result] = await db.query('INSERT INTO customers (name, phone, email) VALUES (?, ?, ?)', [name, phone, email || null]);
        res.json({ customer_id: result.insertId, message: 'Customer added' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/get-customers', authenticateToken, async (req, res) => {
    try {
        const [rows] = await db.query('SELECT * FROM customers');
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/credit', authenticateToken, async (req, res) => {
    try {
        const { customer_id, amount } = req.body;
        await db.query('INSERT INTO credits (customer_id, amount, status) VALUES (?, ?, "Pending")', [customer_id, amount]);
        
        // Fetch customer email to send notification
        const [customer] = await db.query('SELECT email, name FROM customers WHERE customer_id = ?', [customer_id]);
        if (customer.length > 0 && customer[0].email) {
            try {
                await transporter.sendMail({
                    from: process.env.EMAIL_USER,
                    to: customer[0].email,
                    subject: 'Credit Added to Your Account',
                    text: `Hello ${customer[0].name},\n\nA credit of ₹${amount} has been added to your account.\n\nThank you!`
                });
                console.log(`Credit email sent to ${customer[0].email}`);
            } catch (mailErr) {
                console.error('Failed to send credit mail:', mailErr);
            }
        }
        
        res.json({ message: 'Credit added successfully' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/get-credits', authenticateToken, async (req, res) => {
    try {
        const [rows] = await db.query(`
            SELECT c.credit_id, c.customer_id, cu.name as customer_name, cu.phone, cu.email, c.amount, c.status, c.date 
            FROM credits c 
            JOIN customers cu ON c.customer_id = cu.customer_id
        `);
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.put('/update-credit/:id', authenticateToken, async (req, res) => {
    try {
        const { id } = req.params;
        const { amount_paid } = req.body;
        
        const [credits] = await db.query('SELECT amount FROM credits WHERE credit_id = ?', [id]);
        if (credits.length === 0) return res.status(404).json({ error: 'Credit not found' });
        
        const newAmount = credits[0].amount - amount_paid;
        
        if (newAmount <= 0) {
            await db.query('UPDATE credits SET amount = 0, status = "Paid" WHERE credit_id = ?', [id]);
        } else {
            await db.query('UPDATE credits SET amount = ? WHERE credit_id = ?', [newAmount, id]);
        }
        res.json({ message: 'Credit updated successfully' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/send-reminders', authenticateToken, async (req, res) => {
    try {
        const { customer_id } = req.body;
        let query = 'SELECT c.amount, cu.name, cu.email FROM credits c JOIN customers cu ON c.customer_id = cu.customer_id WHERE c.status = "Pending" AND cu.email IS NOT NULL';
        let params = [];
        
        if (customer_id) {
            query += ' AND c.customer_id = ?';
            params.push(customer_id);
        }
        
        const [rows] = await db.query(query, params);
        if (rows.length === 0) return res.json({ message: 'No pending credits with valid emails found.' });

        for (let r of rows) {
            try {
                await transporter.sendMail({
                    from: process.env.EMAIL_USER,
                    to: r.email,
                    subject: 'Action Required: Pending Credit Reminder',
                    text: `Hello ${r.name},\n\nThis is a friendly reminder that you have a pending credit amount of ₹${r.amount}. Please settle this at your earliest convenience.\n\nThank you!`
                });
            } catch(e) { console.error('Failed to send manual reminder:', e); }
        }
        
        res.json({ message: `Successfully sent ${rows.length} reminder(s).` });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ======================= ANALYTICS =======================

app.get('/reports-data', authenticateToken, async (req, res) => {
    try {
        const [salesData] = await db.query(`
            SELECT DATE(date) as date, SUM(total_amount) as total_sales
            FROM sales 
            GROUP BY DATE(date) 
            ORDER BY DATE(date) DESC 
            LIMIT 7
        `);

        const [topProducts] = await db.query(`
            SELECT p.name, SUM(s.quantity) as total_sold
            FROM sales s
            JOIN products p ON s.product_id = p.product_id
            GROUP BY s.product_id
            ORDER BY total_sold DESC
            LIMIT 5
        `);

        const [profitTrends] = await db.query(`
            SELECT DATE(s.date) as date, SUM((p.selling_price - p.purchase_price) * s.quantity) as profit
            FROM sales s
            JOIN products p ON s.product_id = p.product_id
            GROUP BY DATE(s.date)
            ORDER BY DATE(s.date) DESC
            LIMIT 7
        `);

        res.json({ salesData, topProducts, profitTrends });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ======================= WEEKLY REMINDER (CRON) =======================

cron.schedule('0 9 * * 1', async () => {
    console.log('Running weekly reminder check...');
    try {
        const [rows] = await db.query('SELECT c.credit_id, c.amount, cu.name, cu.phone, cu.email FROM credits c JOIN customers cu ON c.customer_id = cu.customer_id WHERE c.status = "Pending"');
        if (rows.length > 0) {
            console.log('-- Pending Credits Reminders --');
            for (let r of rows) {
                console.log(`Reminder: Send SMS to ${r.phone} (${r.name}) to pay Dues: ${r.amount}`);
                if (r.email) {
                    try {
                        await transporter.sendMail({
                            from: process.env.EMAIL_USER,
                            to: r.email,
                            subject: 'Pending Credit Reminder',
                            text: `Hello ${r.name},\n\nThis is a gentle reminder that you have a pending credit amount of ₹${r.amount}. Please settle this at your earliest convenience.\n\nThank you!`
                        });
                        console.log(`Reminder email sent to ${r.email}`);
                    } catch (mailErr) {
                        console.error(`Failed to send reminder to ${r.email}:`, mailErr);
                    }
                }
            }
        }
    } catch (err) {
        console.error('Error running cron job:', err);
    }
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
    console.log(`ERP Backend API Server running on port ${PORT}`);
});