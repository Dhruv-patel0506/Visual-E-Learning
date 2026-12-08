import sqlite3
db = sqlite3.connect(":memory:")
db.execute("CREATE TABLE orders (day TEXT, region TEXT, revenue INT)")
db.executemany("INSERT INTO orders VALUES (?,?,?)", [
    ("2026-11-01", "North", 120), ("2026-11-01", "South", 90),
    ("2026-11-02", "North", 150), ("2026-11-02", "South", 60),
    ("2026-11-03", "North", 100), ("2026-11-03", "South", 130),
])
query = """
SELECT day, region, revenue,
       SUM(revenue) OVER (PARTITION BY region ORDER BY day) AS running_total,
       RANK()       OVER (PARTITION BY day ORDER BY revenue DESC) AS rank_that_day
FROM orders
ORDER BY region, day
"""
for row in db.execute(query):
    print(row)
