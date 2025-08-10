const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
    cors: {
        origin: "*",
        methods: ["GET", "POST"]
    }
});

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'your-super-secret-jwt-key';

// Middleware
app.use(express.json());
app.use(cors());
app.use(express.static('public')); // Serve static files

// Initialize SQLite Database
const db = new sqlite3.Database('./game_database.db');

// Create tables
db.serialize(() => {
    // Users table
    db.run(`CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL,
        email TEXT UNIQUE,
        password_hash TEXT,
        coins INTEGER DEFAULT 100,
        wins INTEGER DEFAULT 0,
        losses INTEGER DEFAULT 0,
        total_games INTEGER DEFAULT 0,
        level INTEGER DEFAULT 1,
        experience INTEGER DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        last_login DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // Game rooms table
    db.run(`CREATE TABLE IF NOT EXISTS game_rooms (
        id TEXT PRIMARY KEY,
        player1_id INTEGER,
        player2_id INTEGER,
        status TEXT DEFAULT 'waiting',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        started_at DATETIME,
        finished_at DATETIME,
        winner_id INTEGER,
        FOREIGN KEY (player1_id) REFERENCES users (id),
        FOREIGN KEY (player2_id) REFERENCES users (id),
        FOREIGN KEY (winner_id) REFERENCES users (id)
    )`);

    // Game history table
    db.run(`CREATE TABLE IF NOT EXISTS game_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        room_id TEXT,
        player1_id INTEGER,
        player2_id INTEGER,
        winner_id INTEGER,
        duration INTEGER,
        player1_score INTEGER DEFAULT 0,
        player2_score INTEGER DEFAULT 0,
        game_data TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (room_id) REFERENCES game_rooms (id),
        FOREIGN KEY (player1_id) REFERENCES users (id),
        FOREIGN KEY (player2_id) REFERENCES users (id),
        FOREIGN KEY (winner_id) REFERENCES users (id)
    )`);

    // Friends table
    db.run(`CREATE TABLE IF NOT EXISTS friends (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        friend_id INTEGER,
        status TEXT DEFAULT 'pending',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users (id),
        FOREIGN KEY (friend_id) REFERENCES users (id)
    )`);

    // Tournaments table
    db.run(`CREATE TABLE IF NOT EXISTS tournaments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        description TEXT,
        max_players INTEGER DEFAULT 8,
        entry_fee INTEGER DEFAULT 0,
        prize_pool INTEGER DEFAULT 0,
        status TEXT DEFAULT 'upcoming',
        start_time DATETIME,
        end_time DATETIME,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    // Tournament participants table
    db.run(`CREATE TABLE IF NOT EXISTS tournament_participants (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tournament_id INTEGER,
        user_id INTEGER,
        position INTEGER,
        prize_won INTEGER DEFAULT 0,
        joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (tournament_id) REFERENCES tournaments (id),
        FOREIGN KEY (user_id) REFERENCES users (id)
    )`);

    // Leaderboard view
    db.run(`CREATE VIEW IF NOT EXISTS leaderboard AS
        SELECT 
            username,
            wins,
            losses,
            total_games,
            level,
            experience,
            coins,
            CASE 
                WHEN total_games > 0 THEN ROUND((wins * 100.0 / total_games), 2)
                ELSE 0 
            END as win_rate
        FROM users 
        WHERE total_games > 0
        ORDER BY wins DESC, win_rate DESC`);
});

// Game state management
const activeRooms = new Map();
const waitingPlayers = [];
const connectedPlayers = new Map();

// Helper functions
function generateRoomId() {
    return Math.random().toString(36).substr(2, 9);
}

function calculateExperience(won, gameLength) {
    let baseExp = 10;
    if (won) baseExp += 25;
    if (gameLength > 300) baseExp += 5; // Bonus for longer games
    return baseExp;
}

function calculateLevel(experience) {
    return Math.floor(experience / 100) + 1;
}

// Authentication middleware
function authenticateToken(req, res, next) {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    if (!token) {
        return res.sendStatus(401);
    }

    jwt.verify(token, JWT_SECRET, (err, user) => {
        if (err) return res.sendStatus(403);
        req.user = user;
        next();
    });
}

// API Routes

// User registration
app.post('/api/register', async (req, res) => {
    const { username, email, password } = req.body;

    try {
        const hashedPassword = await bcrypt.hash(password, 10);
        
        db.run(
            'INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)',
            [username, email, hashedPassword],
            function(err) {
                if (err) {
                    if (err.message.includes('UNIQUE')) {
                        return res.status(400).json({ error: 'Username or email already exists' });
                    }
                    return res.status(500).json({ error: 'Database error' });
                }

                const token = jwt.sign({ id: this.lastID, username }, JWT_SECRET);
                res.json({ 
                    token, 
                    user: { 
                        id: this.lastID, 
                        username, 
                        email,
                        coins: 100,
                        wins: 0,
                        losses: 0,
                        level: 1,
                        experience: 0,
                        total_games: 0
                    } 
                });
            }
        );
    } catch (error) {
        res.status(500).json({ error: 'Server error' });
    }
});

// User login
app.post('/api/login', (req, res) => {
    const { username, password } = req.body;

    db.get(
        'SELECT * FROM users WHERE username = ?',
        [username],
        async (err, user) => {
            if (err) {
                return res.status(500).json({ error: 'Database error' });
            }

            if (!user) {
                return res.status(400).json({ error: 'User not found' });
            }

            try {
                const validPassword = await bcrypt.compare(password, user.password_hash);
                if (!validPassword) {
                    return res.status(400).json({ error: 'Invalid password' });
                }

                // Update last login
                db.run('UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE id = ?', [user.id]);

                const token = jwt.sign({ id: user.id, username: user.username }, JWT_SECRET);
                res.json({ 
                    token, 
                    user: {
                        id: user.id,
                        username: user.username,
                        email: user.email,
                        coins: user.coins,
                        wins: user.wins,
                        losses: user.losses,
                        total_games: user.total_games,
                        level: user.level,
                        experience: user.experience
                    }
                });
            } catch (error) {
                res.status(500).json({ error: 'Server error' });
            }
        }
    );
});

// Get user profile
app.get('/api/profile', authenticateToken, (req, res) => {
    db.get(
        'SELECT id, username, email, coins, wins, losses, total_games, level, experience FROM users WHERE id = ?',
        [req.user.id],
        (err, user) => {
            if (err) {
                return res.status(500).json({ error: 'Database error' });
            }
            res.json(user);
        }
    );
});

// Update user profile
app.put('/api/profile', authenticateToken, (req, res) => {
    const { email } = req.body;
    
    db.run(
        'UPDATE users SET email = ? WHERE id = ?',
        [email, req.user.id],
        function(err) {
            if (err) {
                return res.status(500).json({ error: 'Database error' });
            }
            res.json({ message: 'Profile updated successfully' });
        }
    );
});

// Get leaderboard
app.get('/api/leaderboard', (req, res) => {
    db.all(
        'SELECT * FROM leaderboard LIMIT 50',
        [],
        (err, rows) => {
            if (err) {
                return res.status(500).json({ error: 'Database error' });
            }
            res.json(rows);
        }
    );
});

// Get game history for user
app.get('/api/games/history', authenticateToken, (req, res) => {
    db.all(`
        SELECT 
            gh.*,
            u1.username as player1_name,
            u2.username as player2_name,
            winner.username as winner_name
        FROM game_history gh
        LEFT JOIN users u1 ON gh.player1_id = u1.id
        LEFT JOIN users u2 ON gh.player2_id = u2.id
        LEFT JOIN users winner ON gh.winner_id = winner.id
        WHERE gh.player1_id = ? OR gh.player2_id = ?
        ORDER BY gh.created_at DESC
        LIMIT 20
    `, [req.user.id, req.user.id], (err, rows) => {
        if (err) {
            return res.status(500).json({ error: 'Database error' });
        }
        res.json(rows);
    });
});

// Friends endpoints
app.get('/api/friends', authenticateToken, (req, res) => {
    db.all(`
        SELECT 
            f.*,
            u.username as friend_name,
            u.level as friend_level,
            u.wins as friend_wins
        FROM friends f
        JOIN users u ON f.friend_id = u.id
        WHERE f.user_id = ? AND f.status = 'accepted'
    `, [req.user.id], (err, rows) => {
        if (err) {
            return res.status(500).json({ error: 'Database error' });
        }
        res.json(rows);
    });
});

app.post('/api/friends/add', authenticateToken, (req, res) => {
    const { friendUsername } = req.body;
    
    // First, find the friend's ID
    db.get('SELECT id FROM users WHERE username = ?', [friendUsername], (err, friend) => {
        if (err) {
            return res.status(500).json({ error: 'Database error' });
        }
        
        if (!friend) {
            return res.status(404).json({ error: 'User not found' });
        }
        
        if (friend.id === req.user.id) {
            return res.status(400).json({ error: 'Cannot add yourself as friend' });
        }
        
        // Add friend request
        db.run(
            'INSERT INTO friends (user_id, friend_id) VALUES (?, ?)',
            [req.user.id, friend.id],
            function(err) {
                if (err) {
                    if (err.message.includes('UNIQUE')) {
                        return res.status(400).json({ error: 'Friend request already sent' });
                    }
                    return res.status(500).json({ error: 'Database error' });
                }
                res.json({ message: 'Friend request sent' });
            }
        );
    });
});

// Tournament endpoints
app.get('/api/tournaments', (req, res) => {
    db.all(`
        SELECT 
            t.*,
            COUNT(tp.user_id) as participants_count
        FROM tournaments t
        LEFT JOIN tournament_participants tp ON t.id = tp.tournament_id
        WHERE t.status IN ('upcoming', 'active')
        GROUP BY t.id
        ORDER BY t.start_time ASC
    `, [], (err, rows) => {
        if (err) {
            return res.status(500).json({ error: 'Database error' });
        }
        res.json(rows);
    });
});

// Fixed update game stats for local games
app.post('/api/game/update-stats', authenticateToken, (req, res) => {
    const { won, gameLength = 60 } = req.body;
    const userId = req.user.id;
    
    // Calculate experience and coins
    const experience = calculateExperience(won, gameLength);
    const coinsEarned = won ? 50 : 0;
    
    // Get current user stats
    db.get('SELECT experience, coins, level FROM users WHERE id = ?', [userId], (err, user) => {
        if (err || !user) {
            return res.status(500).json({ error: 'Database error' });
        }
        
        const newExp = user.experience + experience;
        const newLevel = calculateLevel(newExp);
        const newCoins = user.coins + coinsEarned;
        
        // Update user stats with proper coin handling
        const updateQuery = won ? 
            `UPDATE users SET 
                wins = wins + 1, 
                total_games = total_games + 1, 
                experience = ?, 
                level = ?, 
                coins = ?
            WHERE id = ?` :
            `UPDATE users SET 
                losses = losses + 1, 
                total_games = total_games + 1, 
                experience = ?, 
                level = ?,
                coins = ?
            WHERE id = ?`;
        
        const params = [newExp, newLevel, newCoins, userId];
        
        db.run(updateQuery, params, function(updateErr) {
            if (updateErr) {
                console.error('Update error:', updateErr);
                return res.status(500).json({ error: 'Failed to update stats' });
            }
            
            // Get updated user data to return
            db.get('SELECT id, username, coins, wins, losses, total_games, level, experience FROM users WHERE id = ?', 
                [userId], 
                (err, updatedUser) => {
                    if (err) {
                        console.error('Fetch error:', err);
                        return res.status(500).json({ error: 'Failed to fetch updated data' });
                    }
                    
                    res.json({
                        success: true,
                        user: updatedUser,
                        experienceGained: experience,
                        coinsEarned: coinsEarned
                    });
                }
            );
        });
    });
});

app.post('/api/tournaments/join', authenticateToken, (req, res) => {
    const { tournamentId } = req.body;
    
    db.run(
        'INSERT INTO tournament_participants (tournament_id, user_id) VALUES (?, ?)',
        [tournamentId, req.user.id],
        function(err) {
            if (err) {
                if (err.message.includes('UNIQUE')) {
                    return res.status(400).json({ error: 'Already joined this tournament' });
                }
                return res.status(500).json({ error: 'Database error' });
            }
            res.json({ message: 'Successfully joined tournament' });
        }
    );
});

// WebSocket handling
io.on('connection', (socket) => {
    console.log('User connected:', socket.id);

    socket.on('authenticate', (token) => {
        try {
            const decoded = jwt.verify(token, JWT_SECRET);
            socket.userId = decoded.id;
            socket.username = decoded.username;
            connectedPlayers.set(socket.userId, {
                socketId: socket.id,
                username: decoded.username,
                status: 'online'
            });
            
            socket.emit('authenticated', { success: true });
            console.log('User authenticated:', decoded.username);
        } catch (err) {
            socket.emit('authenticated', { success: false, error: 'Invalid token' });
        }
    });

    socket.on('find_match', () => {
        if (!socket.userId) {
            socket.emit('error', { message: 'Not authenticated' });
            return;
        }

        // Check if player is already in queue
        const existingPlayerIndex = waitingPlayers.findIndex(p => p.userId === socket.userId);
        if (existingPlayerIndex !== -1) {
            socket.emit('match_status', { status: 'already_waiting' });
            return;
        }

        // Add to waiting list
        waitingPlayers.push({
            userId: socket.userId,
            username: socket.username,
            socketId: socket.id
        });

        socket.emit('match_status', { status: 'searching' });

        // Try to match with another player
        if (waitingPlayers.length >= 2) {
            const player1 = waitingPlayers.shift();
            const player2 = waitingPlayers.shift();

            const roomId = generateRoomId();
            
            // Create room in database
            db.run(
                'INSERT INTO game_rooms (id, player1_id, player2_id, status) VALUES (?, ?, ?, ?)',
                [roomId, player1.userId, player2.userId, 'active']
            );

            // Create active room
            activeRooms.set(roomId, {
                player1: player1,
                player2: player2,
                gameState: {
                    currentPlayer: 1,
                    projectiles: [],
                    explosions: [],
                    gameOver: false,
                    firing: false
                },
                startTime: Date.now()
            });

            // Join both players to room
            const player1Socket = io.sockets.sockets.get(player1.socketId);
            const player2Socket = io.sockets.sockets.get(player2.socketId);

            if (player1Socket) {
                player1Socket.join(roomId);
                player1Socket.emit('match_found', {
                    roomId,
                    opponent: { username: player2.username },
                    playerNumber: 1
                });
            }

            if (player2Socket) {
                player2Socket.join(roomId);
                player2Socket.emit('match_found', {
                    roomId,
                    opponent: { username: player1.username },
                    playerNumber: 2
                });
            }

            console.log(`Match created: ${player1.username} vs ${player2.username} in room ${roomId}`);
        }
    });

    socket.on('cancel_search', () => {
        const playerIndex = waitingPlayers.findIndex(p => p.userId === socket.userId);
        if (playerIndex !== -1) {
            waitingPlayers.splice(playerIndex, 1);
            socket.emit('match_status', { status: 'cancelled' });
        }
    });

    socket.on('game_move', (data) => {
        const room = activeRooms.get(data.roomId);
        if (!room) return;

        // Broadcast move to room
        socket.to(data.roomId).emit('opponent_move', data);
    });

    socket.on('game_state', (data) => {
        const room = activeRooms.get(data.roomId);
        if (!room) return;

        // Update room game state
        room.gameState = { ...room.gameState, ...data.state };

        // Handle game end
        if (data.type === 'game_end') {
            const gameLength = Math.floor((Date.now() - room.startTime) / 1000);
            const winnerId = data.winner === 1 ? room.player1.userId : room.player2.userId;
            const loserId = data.winner === 1 ? room.player2.userId : room.player1.userId;

            // Update database
            db.run('UPDATE game_rooms SET status = ?, finished_at = CURRENT_TIMESTAMP, winner_id = ? WHERE id = ?',
                ['finished', winnerId, data.roomId]);

            // Save game history
            db.run(`INSERT INTO game_history 
                (room_id, player1_id, player2_id, winner_id, duration, game_data) 
                VALUES (?, ?, ?, ?, ?, ?)`,
                [data.roomId, room.player1.userId, room.player2.userId, winnerId, gameLength, JSON.stringify(room.gameState)]);

            // Update player stats with proper coin handling
            const winnerExp = calculateExperience(true, gameLength);
            const loserExp = calculateExperience(false, gameLength);
            const winnerCoins = 50; // Winner gets 50 coins

            // Update winner stats
            db.get('SELECT experience, coins, level FROM users WHERE id = ?', [winnerId], (err, winnerUser) => {
                if (err || !winnerUser) return;
                
                const newWinnerExp = winnerUser.experience + winnerExp;
                const newWinnerLevel = calculateLevel(newWinnerExp);
                const newWinnerCoins = winnerUser.coins + winnerCoins;

                db.run(`UPDATE users SET 
                    wins = wins + 1, 
                    total_games = total_games + 1, 
                    experience = ?, 
                    level = ?, 
                    coins = ?
                    WHERE id = ?`,
                    [newWinnerExp, newWinnerLevel, newWinnerCoins, winnerId],
                    function(err) {
                        if (err) console.error('Winner update error:', err);
                    }
                );
            });

            // Update loser stats
            db.get('SELECT experience, coins, level FROM users WHERE id = ?', [loserId], (err, loserUser) => {
                if (err || !loserUser) return;
                
                const newLoserExp = loserUser.experience + loserExp;
                const newLoserLevel = calculateLevel(newLoserExp);

                db.run(`UPDATE users SET 
                    losses = losses + 1, 
                    total_games = total_games + 1, 
                    experience = ?, 
                    level = ?,
                    coins = ?
                    WHERE id = ?`,
                    [newLoserExp, newLoserLevel, loserUser.coins, loserId],
                    function(err) {
                        if (err) console.error('Loser update error:', err);
                    }
                );
            });

            // Send updated data to both players after a delay to ensure DB updates complete
            setTimeout(() => {
                db.get('SELECT id, username, coins, wins, losses, total_games, level, experience FROM users WHERE id = ?', [winnerId], (err, winnerData) => {
                    if (err) {
                        console.error('Error fetching winner data:', err);
                        return;
                    }
                    
                    db.get('SELECT id, username, coins, wins, losses, total_games, level, experience FROM users WHERE id = ?', [loserId], (err, loserData) => {
                        if (err) {
                            console.error('Error fetching loser data:', err);
                            return;
                        }
                        
                        // Send to player 1
                        const player1Socket = io.sockets.sockets.get(room.player1.socketId);
                        if (player1Socket) {
                            const isPlayer1Winner = (data.winner === 1);
                            player1Socket.emit('game_ended', {
                                winner: data.winner,
                                stats: {
                                    duration: gameLength,
                                    experienceGained: isPlayer1Winner ? winnerExp : loserExp
                                },
                                updatedUser: isPlayer1Winner ? winnerData : loserData,
                                opponentUser: isPlayer1Winner ? loserData : winnerData
                            });
                        }
                        
                        // Send to player 2
                        const player2Socket = io.sockets.sockets.get(room.player2.socketId);
                        if (player2Socket) {
                            const isPlayer2Winner = (data.winner === 2);
                            player2Socket.emit('game_ended', {
                                winner: data.winner,
                                stats: {
                                    duration: gameLength,
                                    experienceGained: isPlayer2Winner ? winnerExp : loserExp
                                },
                                updatedUser: isPlayer2Winner ? winnerData : loserData,
                                opponentUser: isPlayer2Winner ? loserData : winnerData
                            });
                        }
                    });
                });
            }, 100);

            // Clean up room
            activeRooms.delete(data.roomId);
        }

        // Broadcast state to room
        socket.to(data.roomId).emit('game_state_update', data);
    });

    socket.on('chat_message', (data) => {
        if (data.roomId && activeRooms.has(data.roomId)) {
            socket.to(data.roomId).emit('chat_message', {
                username: socket.username,
                message: data.message,
                timestamp: Date.now()
            });
        }
    });

    socket.on('disconnect', () => {
        console.log('User disconnected:', socket.id);

        // Remove from waiting list
        const playerIndex = waitingPlayers.findIndex(p => p.socketId === socket.id);
        if (playerIndex !== -1) {
            waitingPlayers.splice(playerIndex, 1);
        }

        // Handle active game disconnection
        for (const [roomId, room] of activeRooms.entries()) {
            if (room.player1.socketId === socket.id || room.player2.socketId === socket.id) {
                // Notify remaining player
                socket.to(roomId).emit('opponent_disconnected');
                
                // Mark game as abandoned
                db.run('UPDATE game_rooms SET status = ? WHERE id = ?', ['abandoned', roomId]);
                
                // Clean up room
                activeRooms.delete(roomId);
                break;
            }
        }

        // Remove from connected players
        if (socket.userId) {
            connectedPlayers.delete(socket.userId);
        }
    });
});

// Serve the game client
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Start server
server.listen(PORT, () => {
    console.log(`🚀 Tank Battle Server running on port ${PORT}`);
    console.log(`📊 Database: SQLite (game_database.db)`);
    console.log(`🌐 Game URL: http://localhost:${PORT}`);
});