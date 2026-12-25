const express = require('express');
const path = require('path');
const cors = require('cors');
const dotenv = require('dotenv');
const crypto = require('crypto');

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;
const HAS_MONGO = Boolean(process.env.MONGODB_URI);

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ─── Storage abstraction: MongoDB when configured, else in-memory ───
let Team;           // mongoose model (when MongoDB is used)
let store;          // in-memory store (when MongoDB is not configured)

if (HAS_MONGO) {
    const mongoose = require('mongoose');

    const teamSchema = new mongoose.Schema({
        name: { type: String, required: true, unique: true, trim: true },
        round1: { type: Number, default: null },
        round2: { type: Number, default: null },
        round3: { type: Number, default: null },
        createdAt: { type: Date, default: Date.now }
    });
    teamSchema.virtual('total').get(function () {
        return (this.round1 || 0) + (this.round2 || 0) + (this.round3 || 0);
    });
    teamSchema.set('toJSON', { virtuals: true });
    teamSchema.set('toObject', { virtuals: true });

    let cachedConnection = null;
    async function connectDB() {
        if (cachedConnection && mongoose.connection.readyState === 1) return cachedConnection;
        cachedConnection = await mongoose.connect(process.env.MONGODB_URI);
        console.log('✅ Connected to MongoDB');
        return cachedConnection;
    }

    Team = mongoose.models.Team || mongoose.model('Team', teamSchema);
    app.use('/api', async (req, res, next) => {
        try { await connectDB(); next(); }
        catch (err) { res.status(500).json({ message: 'Database connection failed' }); }
    });

    store = {
        async list() { return Team.find().sort({ createdAt: 1 }); },
        async get(id) { return Team.findById(id); },
        async create(data) {
            const t = new Team(data);
            return t.save();
        },
        async update(id, patch) {
            const t = await Team.findById(id);
            if (!t) return null;
            Object.assign(t, patch);
            return t.save();
        },
        async remove(id) { return Team.findByIdAndDelete(id); }
    };
} else {
    console.log('⚠️  MONGODB_URI not set — using in-memory storage (data resets on restart).');
    const teams = [];

    function shape(t) {
        const { _v, ...rest } = t;
        return { ...rest, total: (t.round1 || 0) + (t.round2 || 0) + (t.round3 || 0) };
    }

    store = {
        async list() {
            return [...teams].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt)).map(shape);
        },
        async get(id) {
            const t = teams.find(x => x._id === id);
            return t ? shape(t) : null;
        },
        async create(data) {
            if (teams.some(t => t.name.toLowerCase() === data.name.toLowerCase())) {
                const err = new Error('duplicate'); err.code = 11000; throw err;
            }
            const t = {
                _id: crypto.randomBytes(12).toString('hex'),
                name: data.name,
                round1: data.round1 ?? null,
                round2: data.round2 ?? null,
                round3: data.round3 ?? null,
                createdAt: new Date().toISOString()
            };
            teams.push(t);
            return shape(t);
        },
        async update(id, patch) {
            const t = teams.find(x => x._id === id);
            if (!t) return null;
            if (patch.name) {
                if (teams.some(x => x._id !== id && x.name.toLowerCase() === patch.name.toLowerCase())) {
                    const err = new Error('duplicate'); err.code = 11000; throw err;
                }
                t.name = patch.name;
            }
            for (const k of ['round1', 'round2', 'round3']) {
                if (patch[k] !== undefined) t[k] = patch[k];
            }
            return shape(t);
        },
        async remove(id) {
            const i = teams.findIndex(x => x._id === id);
            if (i === -1) return null;
            return shape(teams.splice(i, 1)[0]);
        }
    };
}

// ─── Routes ────────────────────────────────────────
app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', storage: HAS_MONGO ? 'mongodb' : 'memory' });
});

app.get('/api/teams', async (req, res) => {
    try {
        res.json(await store.list());
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
});

app.get('/api/teams/:id', async (req, res) => {
    try {
        const team = await store.get(req.params.id);
        if (!team) return res.status(404).json({ message: 'Team not found' });
        res.json(team);
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
});

app.post('/api/teams', async (req, res) => {
    if (!req.body.name || !req.body.name.trim()) {
        return res.status(400).json({ message: 'Team name is required' });
    }
    try {
        const created = await store.create({
            name: req.body.name.trim(),
            round1: req.body.round1 ?? null,
            round2: req.body.round2 ?? null,
            round3: req.body.round3 ?? null
        });
        res.status(201).json(created);
    } catch (err) {
        if (err.code === 11000) {
            return res.status(409).json({ message: 'A team with this name already exists' });
        }
        res.status(400).json({ message: err.message });
    }
});

app.patch('/api/teams/:id', async (req, res) => {
    try {
        const patch = {};
        if (req.body.round1 !== undefined) patch.round1 = req.body.round1;
        if (req.body.round2 !== undefined) patch.round2 = req.body.round2;
        if (req.body.round3 !== undefined) patch.round3 = req.body.round3;
        if (req.body.name !== undefined) patch.name = String(req.body.name).trim();
        const updated = await store.update(req.params.id, patch);
        if (!updated) return res.status(404).json({ message: 'Team not found' });
        res.json(updated);
    } catch (err) {
        if (err.code === 11000) {
            return res.status(409).json({ message: 'A team with this name already exists' });
        }
        res.status(400).json({ message: err.message });
    }
});

app.delete('/api/teams/:id', async (req, res) => {
    try {
        const deleted = await store.remove(req.params.id);
        if (!deleted) return res.status(404).json({ message: 'Team not found' });
        res.json({ message: 'Team deleted successfully' });
    } catch (err) {
        res.status(500).json({ message: err.message });
    }
});

// Fallback to index.html for client-side routes
app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Only listen locally (Vercel handles this in production)
if (process.env.NODE_ENV !== 'production' && process.env.NODE_ENV !== 'test') {
    app.listen(PORT, () => {
        console.log(`🚀 Server is running on http://localhost:${PORT}`);
    });
}

// Export for Vercel serverless
module.exports = app;
