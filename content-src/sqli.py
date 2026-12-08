import sqlite3
db = sqlite3.connect(":memory:")
db.execute("CREATE TABLE users (email TEXT, pw_hash TEXT)")
db.execute("INSERT INTO users VALUES ('asha@example.com', 'x9f...')")

user_input = "' OR '1'='1"
unsafe = f"SELECT email FROM users WHERE pw_hash = '{user_input}'"
print(unsafe)
print(db.execute(unsafe).fetchall())            # rows returned -> bypass

safe = "SELECT email FROM users WHERE pw_hash = ?"
print(db.execute(safe, (user_input,)).fetchall())  # [] -> input stays data
