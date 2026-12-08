import numpy as np

# 7 days x 3 stores of units sold (rows = days, cols = stores)
sales = np.array([[12, 30, 7], [15, 28, 9], [11, 35, 6],
                  [18, 40, 10], [22, 44, 12], [30, 52, 15], [27, 49, 14]])
print(sales.shape, sales.dtype)        # (7, 3) int64
print(sales.sum(axis=0))               # total per store
mixed = np.array([1, 2.5, 3])
print(mixed.dtype)                     # float64: one float upcasts all
print(np.zeros((2, 3)))                # default dtype float64
print(np.full((2, 2), 7))
print(np.arange(0, 1, 0.25))           # stop is EXCLUDED
print(np.linspace(99, 199, 5))         # stop is INCLUDED (5 price points)
print(np.array([1, 2, 3], ndmin=2).shape)
