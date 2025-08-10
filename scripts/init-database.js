const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcrypt');

// Create and initialize database
const db = new sqlite3.Database('./game_database.db');

console.log('🚀 Initializing Tank Battle Database...');

db.serialize(async () => {
    // Drop existing tables if they exist (for fresh start)
    console.log('📋 Dropping existing tables...');
    db.run('DROP TABLE IF EXISTS tournament_participants');
    db.run('DROP TABLE IF EXISTS tournaments');
    db.run('DROP TABLE IF EXISTS friends');
    db.run('DROP TABLE IF EXISTS game_history');
    db.run('DROP TABLE IF EXISTS game_rooms');
    db.run('DROP TABLE IF EXISTS users');
    db.run('DROP VIEW IF EXISTS leaderboard');

    // Create users table
    console.log('👤 Creating users table...');
    db.run(`CREATE TABLE users (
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

    // Create game rooms table
    console.log('🎮 Creating game_rooms table...');
    db.run(`CREATE TABLE game_rooms (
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

    // Create game history table
    console.log('📊 Creating game_history table...');
    db.run(`CREATE TABLE game_history (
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

    // Create friends table
    console.log('👥 Creating friends table...');
    db.run(`CREATE TABLE friends (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        friend_id INTEGER,
        status TEXT DEFAULT 'pending',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(user_id, friend_id),
        FOREIGN KEY (user_id) REFERENCES users (id),
        FOREIGN KEY (friend_id) REFERENCES users (id)
    )`);

    // Create tournaments table
    console.log('🏆 Creating tournaments table...');
    db.run(`CREATE TABLE tournaments (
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

    // Create tournament participants table
    console.log('🎯 Creating tournament_participants table...');
    db.run(`CREATE TABLE tournament_participants (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tournament_id INTEGER,
        user_id INTEGER,
        position INTEGER,
        prize_won INTEGER DEFAULT 0,
        joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(tournament_id, user_id),
        FOREIGN KEY (tournament_id) REFERENCES tournaments (id),
        FOREIGN KEY (user_id) REFERENCES users (id)
    )`);

    // Create leaderboard view
    console.log('📈 Creating leaderboard view...');
    db.run(`CREATE VIEW leaderboard AS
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

    // Create indexes for better performance
    console.log('⚡ Creating indexes...');
    db.run('CREATE INDEX idx_users_username ON users(username)');
    db.run('CREATE INDEX idx_users_email ON users(email)');
    db.run('CREATE INDEX idx_game_rooms_status ON game_rooms(status)');
    db.run('CREATE INDEX idx_game_history_created_at ON game_history(created_at)');
    db.run('CREATE INDEX idx_friends_user_id ON friends(user_id)');
    db.run('CREATE INDEX idx_tournaments_status ON tournaments(status)');

    console.log('✅ Database tables created successfully!');
    console.log('🔧 Adding some sample data...');

    // Create some sample users
    const users = [
        { username: 'AlphaCommander', email: 'alpha@tanks.com', coins: 150, wins: 12, losses: 3, level: 3 },
        { username: 'BetaDestroyer', email: 'beta@tanks.com', coins: 200, wins: 18, losses: 7, level: 4 },
        { username: 'GammaStrike', email: 'gamma@tanks.com', coins: 120, wins: 8, losses: 5, level: 2 },
        { username: 'DeltaForce', email: 'delta@tanks.com', coins: 300, wins: 25, losses: 10, level: 5 },
        { username: 'EpsilonElite', email: 'epsilon@tanks.com', coins: 180, wins: 15, losses: 8, level: 3 }
    ];

    for (const user of users) {
        const hashedPassword = await bcrypt.hash('password123', 10);
        const totalGames = user.wins + user.losses;
        const experience = user.level * 100;
        
        db.run(`INSERT INTO users 
            (username, email, password_hash, coins, wins, losses, total_games, level, experience) 
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [user.username, user.email, hashedPassword, user.coins, user.wins, user.losses, totalGames, user.level, experience],
            function(err) {
                if (err) {
                    console.error(`Error creating user ${user.username}:`, err.message);
                } else {
                    console.log(`👤 Created user: ${user.username}`);
                }
            }
        );
    }

    // Create sample tournaments
    const tournaments = [
        {
            name: 'Weekly Tank Warfare Championship',
            description: 'Compete for glory and 1000 coins!',
            max_players: 16,
            entry_fee: 50,
            prize_pool: 1000,
            status: 'upcoming',
            start_time: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString() // 1 week from now
        },
        {
            name: 'Rookie Tournament',
            description: 'For players level 1-3 only',
            max_players: 8,
            entry_fee: 25,
            prize_pool: 300,
            status: 'upcoming',
            start_time: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString() // 3 days from now
        },
        {
            name: 'Elite Masters Cup',
            description: 'High-stakes tournament for experienced players',
            max_players: 32,
            entry_fee: 100,
            prize_pool: 5000,
            status: 'upcoming',
            start_time: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString() // 2 weeks from now
        }
    ];

    tournaments.forEach((tournament, index) => {
        db.run(`INSERT INTO tournaments 
            (name, description, max_players, entry_fee, prize_pool, status, start_time) 
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [tournament.name, tournament.description, tournament.max_players, 
             tournament.entry_fee, tournament.prize_pool, tournament.status, tournament.start_time],
            function(err) {
                if (err) {
                    console.error(`Error creating tournament ${tournament.name}:`, err.message);
                } else {
                    console.log(`🏆 Created tournament: ${tournament.name}`);
                }
            }
        );
    });

    // Add some sample game history
    setTimeout(() => {
        console.log('📊 Adding sample game history...');
        
        const sampleGames = [
            { player1_id: 1, player2_id: 2, winner_id: 1, duration: 180 },
            { player1_id: 2, player2_id: 3, winner_id: 2, duration: 240 },
            { player1_id: 3, player2_id: 4, winner_id: 4, duration: 320 },
            { player1_id: 1, player2_id: 4, winner_id: 1, duration: 195 },
            { player1_id: 2, player2_id: 5, winner_id: 5, duration: 275 }
        ];

        sampleGames.forEach((game, index) => {
            const roomId = `room_${Date.now()}_${index}`;
            
            // Create game room
            db.run(`INSERT INTO game_rooms 
                (id, player1_id, player2_id, status, winner_id, finished_at) 
                VALUES (?, ?, ?, 'finished', ?, CURRENT_TIMESTAMP)`,
                [roomId, game.player1_id, game.player2_id, game.winner_id]);
            
            // Create game history
            db.run(`INSERT INTO game_history 
                (room_id, player1_id, player2_id, winner_id, duration, game_data) 
                VALUES (?, ?, ?, ?, ?, ?)`,
                [roomId, game.player1_id, game.player2_id, game.winner_id, game.duration, 
                 JSON.stringify({ weapons_used: ['plasma', 'agni', 'brahmos'], terrain_changes: 15 })]);
        });

        // Add some friend relationships
        const friendships = [
            { user_id: 1, friend_id: 2, status: 'accepted' },
            { user_id: 1, friend_id: 3, status: 'accepted' },
            { user_id: 2, friend_id: 4, status: 'accepted' },
            { user_id: 3, friend_id: 5, status: 'pending' },
            { user_id: 4, friend_id: 5, status: 'accepted' }
        ];

        friendships.forEach(friendship => {
            db.run(`INSERT INTO friends (user_id, friend_id, status) VALUES (?, ?, ?)`,
                [friendship.user_id, friendship.friend_id, friendship.status]);
        });

        console.log('🎮 Sample game data created!');
        console.log('✅ Database initialization complete!');
        console.log('');
        console.log('🔐 Sample user credentials:');
        console.log('Username: AlphaCommander | Password: password123');
        console.log('Username: BetaDestroyer   | Password: password123');
        console.log('Username: GammaStrike     | Password: password123');
        console.log('Username: DeltaForce      | Password: password123');
        console.log('Username: EpsilonElite    | Password: password123');
        console.log('');
        console.log('🚀 Ready to start the server with: npm start');
        
        db.close((err) => {
            if (err) {
                console.error('Error closing database:', err.message);
            } else {
                console.log('📚 Database connection closed.');
            }
        });
    }, 1000); // Wait for user creation to complete
});