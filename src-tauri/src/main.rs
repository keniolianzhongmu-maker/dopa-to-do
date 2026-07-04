#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

// Cargo.toml に追加してください: chrono = "0.4"
use chrono::{NaiveDate, Datelike, Duration};
use rusqlite::{Connection, Result, params};
use std::sync::Mutex;
use serde::{Serialize, Deserialize};

struct AppState {
    conn: Mutex<Connection>,
}

/* -----------------------------
   ENTITY
------------------------------*/
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Todo {
    id: i64,
    title: String,
    description: String,
    due_date: String,
    done: bool,
    parent_id: Option<i64>,
    // ★完了した日時（"今日できたこと"パネル用）。未完了なら None。
    completed_at: Option<String>,
}

// ★週次ミニチャート用の1日分の完了数
#[derive(Serialize)]
struct DayStat {
    date: String,
    count: i64,
}

/* -----------------------------
   INIT DB
------------------------------*/
fn init_db(conn: &Connection) -> Result<()> {
    println!("=== INIT DB ===");

    conn.execute(
        "CREATE TABLE IF NOT EXISTS todos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            description TEXT,
            due_date TEXT,
            done INTEGER NOT NULL DEFAULT 0,
            parent_id INTEGER NULL
        )",
        [],
    )?;

    // ★既存DBをアップグレードする場合用（安全。既に存在すればエラーを無視するだけ）
    let _ = conn.execute("ALTER TABLE todos ADD COLUMN parent_id INTEGER", []);
    let _ = conn.execute("ALTER TABLE todos ADD COLUMN completed_at TEXT", []);

    // ★日次の撃破(完了)カウントを永続化するテーブル。
    //   webviewのlocalStorageは再起動やポート変化で消えることがあるため、
    //   アプリ本体と同じSQLiteに保存して確実に永続化する。
    conn.execute(
        "CREATE TABLE IF NOT EXISTS daily_stats (
            date TEXT PRIMARY KEY,
            ko_count INTEGER NOT NULL DEFAULT 0
        )",
        [],
    )?;

    println!("=== DB READY ===");
    Ok(())
}

/* -----------------------------
   GET ALL
------------------------------*/
#[tauri::command]
fn get_todos(state: tauri::State<AppState>) -> Vec<Todo> {
    println!("=== HIT get_todos ===");

    let conn = state.conn.lock().unwrap();

    let mut stmt = conn
        .prepare(
            "SELECT id, title, description, due_date, done, parent_id, completed_at
             FROM todos"
        )
        .unwrap();

    let todos = stmt
        .query_map([], |row| {
            Ok(Todo {
                id: row.get(0)?,
                title: row.get(1)?,
                description: row.get(2)?,
                due_date: row.get(3)?,
                done: row.get::<_, i64>(4)? == 1,
                parent_id: row.get::<_, Option<i64>>(5)?,
                completed_at: row.get::<_, Option<String>>(6)?,
            })
        })
        .unwrap();

    let result: Vec<Todo> = todos.map(|t| t.unwrap()).collect();

    println!("=== TODOS COUNT: {} ===", result.len());

    result
}

/* -----------------------------
   ADD
------------------------------*/
#[tauri::command]
fn add_todo(
    state: tauri::State<AppState>,
    title: String,
    description: String,
    due_date: String,
    parent_id: Option<i64>,
) {
    println!("=== HIT add_todo ===");
    println!("title: {}", title);
    println!("parent_id: {:?}", parent_id);

    let conn = state.conn.lock().unwrap();

    let result = conn.execute(
        "INSERT INTO todos (title, description, due_date, done, parent_id)
         VALUES (?1, ?2, ?3, 0, ?4)",
        params![title, description, due_date, parent_id],
    );

    println!("=== INSERT RESULT: {:?} ===", result);
}

/* -----------------------------
   TOGGLE DONE
   ★完了(true)にした瞬間の時刻を completed_at に記録し、
     未完了に戻したら completed_at をクリアする。
     「今日できたこと」パネルはこの値を使って組み立てる。
------------------------------*/
#[tauri::command]
fn toggle_todo(state: tauri::State<AppState>, id: i64, done: bool) {
    println!("=== HIT toggle_todo id={} done={} ===", id, done);

    let conn = state.conn.lock().unwrap();

    let result = if done {
        conn.execute(
            "UPDATE todos SET done = 1, completed_at = datetime('now','localtime') WHERE id = ?1",
            params![id],
        )
    } else {
        conn.execute(
            "UPDATE todos SET done = 0, completed_at = NULL WHERE id = ?1",
            params![id],
        )
    };

    println!("=== TOGGLE RESULT: {:?} ===", result);
}

/* -----------------------------
   UPDATE TODO
------------------------------*/
#[tauri::command]
fn update_todo(
    state: tauri::State<AppState>,
    id: i64,
    title: String,
    description: String,
    due_date: String,
) {
    println!("=== HIT update_todo id={} ===", id);

    let conn = state.conn.lock().unwrap();

    let result = conn.execute(
        "UPDATE todos
         SET title = ?1,
             description = ?2,
             due_date = ?3
         WHERE id = ?4",
        params![title, description, due_date, id],
    );

    println!("=== UPDATE RESULT: {:?} ===", result);
}

/* -----------------------------
   DELETE
------------------------------*/
#[tauri::command]
fn delete_todo(state: tauri::State<AppState>, id: i64) {
    println!("=== HIT delete_todo id={} ===", id);

    let conn = state.conn.lock().unwrap();

    // ★子も消す（重要：ツリー整合性）
    let _ = conn.execute("DELETE FROM todos WHERE parent_id = ?1", params![id]);

    let result = conn.execute("DELETE FROM todos WHERE id = ?1", params![id]);

    println!("=== DELETE RESULT: {:?} ===", result);
}

/* -----------------------------
   DAILY KO COUNT
   date は "YYYY-MM-DD" 形式でフロントから渡す。
------------------------------*/
#[tauri::command]
fn get_daily_ko_count(state: tauri::State<AppState>, date: String) -> i64 {
    println!("=== HIT get_daily_ko_count date={} ===", date);

    let conn = state.conn.lock().unwrap();

    conn.query_row(
        "SELECT ko_count FROM daily_stats WHERE date = ?1",
        params![date],
        |row| row.get(0),
    )
    .unwrap_or(0)
}

#[tauri::command]
fn increment_daily_ko_count(state: tauri::State<AppState>, date: String) -> i64 {
    println!("=== HIT increment_daily_ko_count date={} ===", date);

    let conn = state.conn.lock().unwrap();

    let result = conn.execute(
        "INSERT INTO daily_stats (date, ko_count) VALUES (?1, 1)
         ON CONFLICT(date) DO UPDATE SET ko_count = ko_count + 1",
        params![date],
    );

    println!("=== INCREMENT RESULT: {:?} ===", result);

    conn.query_row(
        "SELECT ko_count FROM daily_stats WHERE date = ?1",
        params![date],
        |row| row.get(0),
    )
    .unwrap_or(0)
}

/* -----------------------------
   WEEK ACTIVE DAYS
   「連続日数（ストリーク）」は途切れた瞬間に0へ戻り罪悪感を生みやすいため、
   代わりに「今週（月〜日）のうち1個以上完了した日数」を返す、ゆるい指標にする。
   週が変われば自然にリセットされるが、「連続記録が途切れた」という
   強い喪失フレーミングにはならない。
------------------------------*/
#[tauri::command]
fn get_week_active_days(state: tauri::State<AppState>, today: String) -> i64 {
    println!("=== HIT get_week_active_days today={} ===", today);

    let conn = state.conn.lock().unwrap();

    let today_date = match NaiveDate::parse_from_str(&today, "%Y-%m-%d") {
        Ok(d) => d,
        Err(_) => return 0,
    };

    let weekday = today_date.weekday().num_days_from_monday() as i64;
    let week_start = today_date - Duration::days(weekday);
    let week_start_str = week_start.format("%Y-%m-%d").to_string();

    let count: i64 = conn
        .query_row(
            "SELECT COUNT(DISTINCT date) FROM daily_stats
             WHERE ko_count > 0 AND date >= ?1 AND date <= ?2",
            params![week_start_str, today],
            |row| row.get(0),
        )
        .unwrap_or(0);

    println!("=== WEEK ACTIVE DAYS: {} ===", count);
    count
}

/* -----------------------------
   WEEK STATS
   今週の月曜〜今日までの日別完了数を返す（ミニチャート用）。
   ランキングや他人との比較は行わず、自分の1週間の推移だけを見せる。
------------------------------*/
#[tauri::command]
fn get_week_stats(state: tauri::State<AppState>, today: String) -> Vec<DayStat> {
    println!("=== HIT get_week_stats today={} ===", today);

    let conn = state.conn.lock().unwrap();

    let today_date = match NaiveDate::parse_from_str(&today, "%Y-%m-%d") {
        Ok(d) => d,
        Err(_) => return vec![],
    };

    let weekday = today_date.weekday().num_days_from_monday() as i64;
    let week_start = today_date - Duration::days(weekday);

    let mut stats = Vec::new();
    for i in 0..=weekday {
        let d = week_start + Duration::days(i);
        let d_str = d.format("%Y-%m-%d").to_string();

        let count: i64 = conn
            .query_row(
                "SELECT ko_count FROM daily_stats WHERE date = ?1",
                params![d_str],
                |row| row.get(0),
            )
            .unwrap_or(0);

        stats.push(DayStat { date: d_str, count });
    }

    stats
}

/* -----------------------------
   MAIN
------------------------------*/
fn main() {
    println!("=== RUST BACKEND STARTED ===");

    let conn = Connection::open("todos.db").expect("DB open failed");

    init_db(&conn).expect("DB init failed");

    let state = AppState {
        conn: Mutex::new(conn),
    };

    tauri::Builder::default()
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            get_todos,
            add_todo,
            toggle_todo,
            update_todo,
            delete_todo,
            get_daily_ko_count,
            increment_daily_ko_count,
            get_week_active_days,
            get_week_stats
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
