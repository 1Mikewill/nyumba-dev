import sqlite3 from 'sqlite3';
import path from 'path';

const dbPath = process.argv[2] || path.join('server','data','nyumba.db');
const sqlite = sqlite3.verbose();
const db = new sqlite.Database(dbPath, sqlite3.OPEN_READONLY, (err)=>{
  if(err){ console.error('Error opening DB:', err.message); process.exit(1); }
});

db.all("SELECT name, type FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name;", (err, rows)=>{
  if(err){ console.error('Query error:', err.message); process.exit(1); }
  console.log('DB file:', dbPath);
  console.log('Tables and views:');
  rows.forEach(r=>console.log('- '+r.type+': '+r.name));
  db.close();
});
