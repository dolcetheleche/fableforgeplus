use rusqlite::{Connection, OpenFlags};
use std::{collections::BTreeMap, fs, os::unix::fs::MetadataExt, path::Path, sync::{Arc, Mutex}, thread};

type Counts = Arc<Mutex<BTreeMap<String, usize>>>;

fn round(dir: &Path, mode: &str, counts: &Counts) {
    fs::create_dir_all(dir.join("K5001")).unwrap();
    let db = dir.join("a.db");
    let bump = |k: String| *counts.lock().unwrap().entry(k).or_default() += 1;
    let ino = || fs::metadata(&db).map(|m| m.ino()).unwrap_or(0);
    let conn = Connection::open_with_flags(&db, OpenFlags::default()).unwrap();
    let result = (|| -> rusqlite::Result<()> {
        if mode == "wal1" {
            conn.pragma_update(None, "journal_mode", "wal")?;
            conn.pragma_update(None, "wal_autocheckpoint", 1)?;
        } else {
            conn.pragma_update(None, "journal_mode", mode)?;
        }
        conn.execute_batch("CREATE TABLE t(a, b)")
    })();
    let first = ino();
    let mut fail = |step: &str, e: rusqlite::Error| {
        let code = e.sqlite_error().map(|x| x.extended_code).unwrap_or(-1);
        bump(format!("{mode}: ERROR {code} at {step}, file number changed: {}", ino() != first));
    };
    if let Err(e) = result { fail("setup", e); }
    if let Err(e) = conn.execute("INSERT INTO t VALUES (1, 2)", []) { fail("insert", e); }
    for n in 0..4 { fs::write(dir.join("K5001").join(format!("0{n}.faba")), "x").unwrap(); }
    if let Err(e) = conn.execute("UPDATE t SET b = 3", []) { fail("update", e); }
    fs::remove_dir_all(dir.join("K5001")).unwrap();
    if let Err(e) = conn.execute("DELETE FROM t", []) { fail("delete", e); }
    if ino() != first { bump(format!("{mode}: file number changed")); }
    // What is left if the card is pulled out now: only the main file
    let copy = std::env::temp_dir().join(format!("{}.db", dir.file_name().unwrap().to_string_lossy()));
    fs::copy(&db, &copy).unwrap();
    let left = Connection::open(&copy).and_then(|c| c.query_row("SELECT count(*) FROM t", [], |r| r.get::<_, i64>(0)));
    bump(format!("{mode}: pulled-out copy has {left:?} rows (0 expected)"));
    let _ = fs::remove_file(&copy);
    drop(conn);
    let _ = fs::remove_dir_all(dir);
    bump(format!("{mode}: rounds"));
}

fn main() {
    let root = std::env::args().nth(1).unwrap();
    for mode in ["delete", "truncate", "wal", "wal1"] {
        let counts: Counts = Default::default();
        let threads: Vec<_> = (0..4).map(|t| {
            let (root, counts) = (root.clone(), counts.clone());
            thread::spawn(move || for i in 0..25 {
                round(&Path::new(&root).join(format!("{mode}-{t}-{i}")), mode, &counts);
            })
        }).collect();
        for t in threads { t.join().unwrap(); }
        for (k, v) in counts.lock().unwrap().iter() { println!("{v:4} x {k}"); }
        println!();
    }
}
