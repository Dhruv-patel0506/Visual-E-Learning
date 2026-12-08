import type { LessonT } from "../../shared/lessonSchema.js";

const CODE = `import numpy as np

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
print(np.array([1, 2, 3], ndmin=2).shape)`;

const OUT = `(7, 3) int64
[135 278  73]
float64
[[0. 0. 0.]
 [0. 0. 0.]]
[[7 7]
 [7 7]]
[0.   0.25 0.5  0.75]
[ 99. 124. 149. 174. 199.]
(1, 3)`;

export const lesson: LessonT = {
  id: "numpy-creating-arrays",
  curriculum: "data-science",
  course: "numpy",
  module: "Week 1 · The ndarray",
  title: "Creating arrays: array, zeros, full, arange, linspace",
  level: "foundation",
  minutes: 55,
  objectives: [
    "Choose the right constructor for a job: from data, placeholders, constants, steps or counts",
    "Predict the dtype NumPy infers, and override it on purpose",
    "Explain why arange excludes stop but linspace includes it, and when floats break that rule",
    "Read every parameter and default of np.array, np.zeros, np.full, np.arange and np.linspace",
  ],
  prerequisites: ["Python lists and nested lists", "Why NumPy exists: Python lists vs typed memory"],
  market: {
    then: {
      period: "1995–2006",
      headline: "Two rival array libraries split scientific Python",
      detail:
        "Numeric (1995) and later numarray (2001) competed, so libraries had to pick one. In 2005–06 Travis Oliphant merged them into NumPy; NumPy 1.0 shipped in 2006 and became the single shared array type.",
    },
    now: {
      period: "2024–today",
      headline: "NumPy 2.x: the foundation under the whole data stack",
      detail:
        "NumPy 2.0 (June 2024) was the first major release in 18 years and cleaned up the API and type-promotion rules. pandas, scikit-learn, SciPy and Matplotlib all build on the ndarray, and array libraries such as PyTorch and JAX copy its API. This lesson's signatures come from NumPy 2.5.",
    },
    why_it_matters:
      "Most data jobs start by getting raw data into an array with the right shape and dtype. A wrong dtype (int when you needed float) or an off-by-one range silently changes every result after it.",
    sources: [
      { label: "NumPy project history (numpy.org/about)", as_of: "2024" },
      { label: "NumPy 2.0.0 release notes", as_of: "June 2024" },
      { label: "Signatures introspected from installed NumPy", as_of: "NumPy 2.5.3" },
    ],
  },
  segments: [
    {
      kind: "hook",
      title: "A store manager's week, as a grid",
      story:
        "A retail chain tracks units sold for 3 stores over 7 days. In a spreadsheet that's 21 cells. In NumPy it's one 7×3 array, and 'total per store' or 'best day' becomes one line of code instead of a formula dragged across cells.",
      stats: [
        { value: "7 × 3", label: "days × stores in our grid" },
        { value: "2006", label: "NumPy 1.0 unifies the ecosystem" },
        { value: "2024", label: "NumPy 2.0: first major in 18 years" },
      ],
      narration: [
        "Picture a retail chain with three stores, tracking units sold every day for a week.",
        "That's a grid: seven rows for days, three columns for stores.",
        "Today you'll learn the five ways NumPy builds grids like this, with every parameter and every default.",
      ],
    },
    {
      kind: "concept",
      title: "Five constructors, five jobs",
      visual: "grid",
      points: [
        { head: "np.array(data)", body: "You already have the values (a list, nested lists, another array). NumPy copies them into typed memory." },
        { head: "np.zeros / ones / empty(shape)", body: "You know the shape but not the values yet, e.g. a results table you'll fill in a loop." },
        { head: "np.full(shape, fill_value)", body: "Every cell starts at the same constant, e.g. a default price of 7." },
        { head: "np.arange(start, stop, step)", body: "You know the step size. Half-open: start included, stop excluded, like Python's range." },
        { head: "np.linspace(start, stop, num)", body: "You know how many points you want. Closed: both ends included by default." },
      ],
      narration: [
        "Every array starts from one of five questions.",
        "Do I already have the data? Use np.array.",
        "Do I only know the shape? Use zeros, ones or empty.",
        "Should every cell start equal? Use full.",
        "Do I know the step, or do I know the count? Step means arange; count means linspace.",
      ],
    },
    {
      kind: "code",
      title: "Building the store grid and friends",
      language: "python",
      code: CODE,
      walkthrough: [
        { lines: [4, 5], explain: "Nested lists become a 2-D array. The outer list is axis 0 (7 days), each inner list is axis 1 (3 stores). Every row must have the same length or NumPy refuses to build a regular grid." },
        { lines: [6], explain: "shape is (7, 3). dtype is inferred as int64 because every value is a Python int; on Windows with older NumPy versions it could be int32." },
        { lines: [7], explain: "sum(axis=0) collapses the days axis, leaving one total per store: 135, 278 and 73." },
        { lines: [8, 9], explain: "Mix one float into ints and NumPy upcasts the whole array to float64. Arrays are homogeneous: one dtype for every element." },
        { lines: [10], explain: "zeros takes a shape tuple. Its default dtype is float64, which is why it prints 0. and not 0." },
        { lines: [11], explain: "full infers dtype from fill_value: 7 is an int, so the result is int64. Pass 7.0 or dtype=float to get floats." },
        { lines: [12], explain: "arange stops before 1: [0, 0.25, 0.5, 0.75]. This is the half-open interval [start, stop)." },
        { lines: [13], explain: "linspace returns exactly 5 evenly spaced points from 99 to 199 inclusive, a typical price-testing grid." },
        { lines: [14], explain: "ndmin=2 prepends 1s to the shape until it has 2 dimensions: (3,) becomes (1, 3), a row vector." },
      ],
      output: OUT,
      verified: true,
      narration: [
        "Here's our sales grid as a NumPy array. Seven rows, three columns, int64.",
        "One line gives totals per store.",
        "Watch the dtype: one float turns everything into float64.",
        "And notice: arange stops before one, but linspace includes one ninety-nine.",
      ],
    },
    {
      kind: "compare",
      title: "arange vs linspace: when floats bite",
      left: {
        label: "np.arange(1, 1.3, 0.1)",
        body: "You ask for a step. Its length is ceil((stop - start) / step), and with float round-off 0.3/0.1 comes out slightly above 3. You get 4 values, and the 'excluded' stop 1.3 shows up.",
        code: "np.arange(1, 1.3, 0.1)\n# array([1. , 1.1, 1.2, 1.3])  <- 1.3 included!",
      },
      right: {
        label: "np.linspace(1, 1.2, 3)",
        body: "You ask for a count. You always get exactly num points, and endpoint=True makes the stop explicit and predictable.",
        code: "np.linspace(1, 1.2, 3)\n# array([1. , 1.1, 1.2])",
      },
      verdict: "Use arange for integer steps (indices, days). For float ranges, use linspace: you control the count, so the length never surprises you.",
      narration: [
        "Here's a trap that catches professionals.",
        "With float steps, arange can include the value you thought was excluded.",
        "The fix: for float ranges, ask for a count with linspace, not a step.",
      ],
    },
    {
      kind: "overlay3d",
      title: "See the shapes",
      why_3d: "Shape is spatial: axis 0 runs down, axis 1 runs across, and ndmin adds a dimension you can't see in printed output.",
      brief:
        "Visualize a NumPy array `sales` of shape (7, 3): 7 days (axis 0, down) by 3 stores (axis 1, across), values [12,30,7, 15,28,9, 11,35,6, 18,40,10, 22,44,12, 30,52,15, 27,49,14]. Step 1: axis 0 runs down the days. Step 2: sales.sum(axis=0) collapses the rows into a (3,) vector [135, 278, 73], show the flow from matrix to result. Step 3: np.array([1,2,3], ndmin=2) gives shape (1, 3), a leading dimension of size 1 is prepended.",
      narration: [
        "Let's see these shapes in 3D.",
        "Axis zero runs down the seven days. Summing over it collapses each column into one store total.",
        "And ndmin simply adds a leading dimension of size one.",
      ],
    },
    {
      kind: "recap",
      title: "What you can now do",
      points: [
        "np.array copies existing data; dtype is inferred and the array is homogeneous",
        "zeros/ones/empty need only a shape; zeros and ones default to float64",
        "full infers dtype from fill_value unless you pass dtype",
        "arange = step-based, half-open; linspace = count-based, endpoint included",
        "Float steps make arange's length unpredictable, so use linspace",
      ],
      next_up: "dtypes in depth: int8 to float64, casting and overflow",
      narration: ["Quick recap.", "You know five constructors, their defaults, and the float trap.", "Next: dtypes, the reason your int8 sales numbers might overflow."],
    },
  ],
  terms: [
    { term: "ndarray", short: "NumPy's N-dimensional array object.", deep: "A block of contiguous typed memory plus metadata: shape, dtype and strides. Operations run in compiled C loops over that memory instead of Python-level loops, which is where the speed comes from.", example: "The 7×3 sales grid is one ndarray holding 21 int64 values: 168 bytes in a single block.", misconception: "It is not a list of lists. Once built, you cannot append to it in place; resizing creates a new array.", related: ["dtype", "shape"] },
    { term: "dtype", short: "The type of every element in an array.", deep: "Every element shares one dtype (int64, float32, bool, ...), so each takes the same number of bytes and NumPy can compute addresses with arithmetic. When you don't specify a dtype, NumPy infers one that can hold all the values.", example: "np.array([1, 2.5, 3]).dtype is float64 because 2.5 can't be stored as an int.", misconception: "Changing a.dtype by assignment doesn't convert values; it reinterprets the raw bytes. Use a.astype(new_dtype) to convert.", related: ["upcasting"] },
    { term: "shape", short: "A tuple with the length of each axis.", deep: "shape[0] is the size of axis 0 (rows), shape[1] the size of axis 1, and so on. len(shape) is ndim. Reductions with axis=k remove dimension k from the shape.", example: "sales.shape == (7, 3); sales.sum(axis=0).shape == (3,).", related: ["ndim", "axis"] },
    { term: "axis", short: "One direction of an array, numbered from 0.", deep: "axis=0 moves down rows, axis=1 moves across columns. 'Reduce along axis 0' means combining the values you meet while walking down axis 0, so that axis disappears.", example: "sales.sum(axis=0) gives totals per store; sales.sum(axis=1) gives totals per day.", misconception: "axis=0 does not mean 'per row'. It removes the row axis, so you get one result per column." },
    { term: "Upcasting (type promotion)", short: "Converting to a wider type so every value fits.", deep: "When inputs have different dtypes, NumPy picks a result type that can represent all of them: int + float → float64, int32 + int64 → int64. NumPy 2 (NEP 50) made Python scalars 'weak', so np.int8(100) + 1 stays int8.", example: "np.array([1, 2.5, 3]) becomes float64 because of the single 2.5.", related: ["dtype"] },
    { term: "Half-open interval [start, stop)", short: "Includes start, excludes stop.", deep: "Python's range and NumPy's arange use half-open intervals, so the length is simply stop - start for step 1, and consecutive ranges join without overlap: [0,5) + [5,10) = [0,10).", example: "np.arange(5) → [0 1 2 3 4], five values, without 5.", misconception: "With float steps, round-off can make the stop value appear anyway. Use linspace for floats." },
    { term: "endpoint", short: "linspace flag: include the stop value or not.", deep: "endpoint=True (the default) divides [start, stop] into num-1 gaps. endpoint=False divides it into num gaps and drops stop, which is useful for periodic data like angles, where 0 and 2π are the same point.", example: "np.linspace(0, 1, 5, endpoint=False) → [0. 0.2 0.4 0.6 0.8]." },
    { term: "Memory order (C vs F)", short: "Row-major vs column-major layout.", deep: "order='C' stores each row contiguously; order='F' (Fortran) stores each column contiguously. The values are identical; only the speed of row-wise vs column-wise traversal changes. 'K' keeps the input's existing layout.", example: "Most NumPy defaults are 'C'; LAPACK routines prefer 'F'." },
  ],
  api: [
    {
      name: "np.array",
      signature: "np.array(object, dtype=None, *, copy=True, order='K', subok=False, ndmin=0, ndmax=0, like=None)",
      summary: "Create an array from existing data: lists, tuples, nested sequences, other arrays or anything with __array__.",
      params: [
        { name: "object", type: "array_like", default: "required", desc: "The data: a scalar, (nested) sequence, or an object exposing the array interface." },
        { name: "dtype", type: "data-type", default: "None", desc: "Element type. None means infer the smallest type that holds all values, using promotion rules." },
        { name: "copy", type: "bool | None", default: "True", desc: "True: always copy. None: copy only when needed (nested sequence, dtype/order change). False: raise ValueError if a copy can't be avoided. NumPy 2 semantics." },
        { name: "order", type: "{'K','A','C','F'}", default: "'K'", desc: "Memory layout. For new data from lists the result is C order unless 'F' is given. 'K' keeps the input array's layout as closely as possible." },
        { name: "subok", type: "bool", default: "False", desc: "If True, subclasses (e.g. np.ma.MaskedArray) pass through; otherwise the result is a base ndarray." },
        { name: "ndmin", type: "int", default: "0", desc: "Minimum number of dimensions. Ones are prepended to the shape until it is met." },
        { name: "ndmax", type: "int", default: "0", desc: "Maximum dimensions to create from nested sequences (0 = recurse fully). Deeper levels stay as Python objects; needs dtype=object." },
        { name: "like", type: "array_like", default: "None", desc: "Reference object for __array_function__ dispatch, so libraries like CuPy or Dask can create their own array type." },
      ],
      returns: "ndarray satisfying the requested dtype, layout and dimensions.",
      example: "np.array([[1, 2], [3, 4]], dtype=np.float32, ndmin=3).shape",
      output: "(1, 2, 2)",
      notes: [
        "Ragged nested lists (rows of different lengths) raise ValueError in NumPy ≥ 1.24 unless you pass dtype=object.",
        "copy=False changed meaning in NumPy 2.0: it now raises when a copy is needed, instead of quietly copying.",
      ],
    },
    {
      name: "np.zeros",
      signature: "np.zeros(shape, dtype=None, order='C', *, device=None, like=None)",
      summary: "New array of the given shape, filled with zeros.",
      params: [
        { name: "shape", type: "int | tuple of int", default: "required", desc: "e.g. 5 or (2, 3)." },
        { name: "dtype", type: "data-type", default: "None → float64", desc: "Element type; the effective default is numpy.float64." },
        { name: "order", type: "{'C','F'}", default: "'C'", desc: "Row-major or column-major memory." },
        { name: "device", type: "str", default: "None", desc: "Array API interoperability only; must be 'cpu' if passed (added in 2.0)." },
        { name: "like", type: "array_like", default: "None", desc: "Dispatch reference for non-NumPy arrays." },
      ],
      returns: "ndarray of zeros.",
      example: "np.zeros((2, 3), dtype=int)",
      output: "array([[0, 0, 0],\n       [0, 0, 0]])",
      notes: ["np.ones has the identical signature.", "np.empty skips initialization: faster, but it contains garbage until you write to it."],
    },
    {
      name: "np.full",
      signature: "np.full(shape, fill_value, dtype=None, order='C', *, device=None, like=None)",
      summary: "New array of the given shape with every element set to fill_value.",
      params: [
        { name: "shape", type: "int | tuple of int", default: "required", desc: "Output shape." },
        { name: "fill_value", type: "scalar | array_like", default: "required", desc: "Value for every cell. An array_like is broadcast to shape." },
        { name: "dtype", type: "data-type", default: "None → np.array(fill_value).dtype", desc: "Inferred from fill_value: 7 → int64, 7.0 → float64." },
        { name: "order", type: "{'C','F'}", default: "'C'", desc: "Memory layout." },
        { name: "device", type: "str", default: "None", desc: "Array API interoperability; 'cpu' only." },
        { name: "like", type: "array_like", default: "None", desc: "Dispatch reference." },
      ],
      returns: "ndarray filled with fill_value.",
      example: "np.full((2, 2), 7)",
      output: "array([[7, 7],\n       [7, 7]])",
      notes: ["Unlike zeros/ones, the default dtype follows fill_value, not float64."],
    },
    {
      name: "np.arange",
      signature: "np.arange([start,] stop[, step,], *, dtype=None, device=None, like=None)",
      summary: "Evenly spaced values in the half-open interval [start, stop) with a given step.",
      params: [
        { name: "start", type: "int | real", default: "0", desc: "First value, included. If only one positional argument is given, it is stop." },
        { name: "stop", type: "int | real", default: "required", desc: "End of the interval, excluded (except for float round-off cases)." },
        { name: "step", type: "int | real", default: "1", desc: "Spacing out[i+1] - out[i]. If step is given positionally, start must be given too." },
        { name: "dtype", type: "data-type", default: "None", desc: "Inferred from start/stop/step if not given." },
        { name: "device", type: "str", default: "None", desc: "Array API interoperability; 'cpu' only." },
        { name: "like", type: "array_like", default: "None", desc: "Dispatch reference." },
      ],
      returns: "1-D ndarray of length ceil((stop - start) / step).",
      example: "np.arange(1, 1.3, 0.1)",
      output: "array([1. , 1.1, 1.2, 1.3])",
      notes: ["The output length is not numerically stable for float steps; prefer linspace.", "The introspected signature is arange(start_or_stop, /, stop=None, step=1, ...): the first argument's meaning depends on how many you pass."],
    },
    {
      name: "np.linspace",
      signature: "np.linspace(start, stop, num=50, endpoint=True, retstep=False, dtype=None, axis=0, *, device=None)",
      summary: "num evenly spaced samples over [start, stop].",
      params: [
        { name: "start", type: "array_like", default: "required", desc: "First value." },
        { name: "stop", type: "array_like", default: "required", desc: "Last value (included when endpoint=True)." },
        { name: "num", type: "int", default: "50", desc: "Number of samples; must be non-negative." },
        { name: "endpoint", type: "bool", default: "True", desc: "Include stop. False gives num gaps and omits stop, which suits periodic data." },
        { name: "retstep", type: "bool", default: "False", desc: "If True, also return the step size: (samples, step)." },
        { name: "dtype", type: "data-type", default: "None", desc: "Inferred from start and stop. Never inferred as an integer type: you get floats unless you ask otherwise." },
        { name: "axis", type: "int", default: "0", desc: "When start/stop are arrays, the axis along which samples are stored." },
        { name: "device", type: "str", default: "None", desc: "Array API interoperability; 'cpu' only." },
      ],
      returns: "ndarray of num samples, or (samples, step) if retstep=True.",
      example: "np.linspace(0, 1, 3, retstep=True)",
      output: "(array([0. , 0.5, 1. ]), np.float64(0.5))",
      notes: ["The default num=50 surprises people: np.linspace(0, 1) gives 50 points, not 2.", "np.logspace has the same shape of signature, plus base=10.0."],
    },
  ],
  practice: [
    { type: "mcq", id: "q1", prompt: "What is the dtype of np.zeros((3, 3))?", options: ["int64", "float64", "bool", "It depends on the platform"], answer: 1, explain: "zeros, ones and empty default to numpy.float64 unless dtype is given." },
    { type: "predict", id: "q2", prompt: "Predict the output.", code: "import numpy as np\nprint(np.arange(1, 1.3, 0.1))", answer: "[1.  1.1 1.2 1.3]", explain: "Float round-off makes ceil(0.3/0.1) = 4, so the 'excluded' stop appears." },
    { type: "mcq", id: "q3", prompt: "You need exactly 12 evenly spaced monthly price points between 10 and 21 inclusive. Which call?", options: ["np.arange(10, 21, 1)", "np.linspace(10, 21, 12)", "np.arange(10, 22)", "np.full(12, 10)"], answer: 1, explain: "linspace is count-based and includes the endpoint. arange(10, 22) also gives 12 ints, but linspace states the intent (count) and works for non-integer bounds." },
    { type: "predict", id: "q4", prompt: "What does this print?", code: "import numpy as np\nprint(np.full((2, 2), 7).dtype, np.full((2, 2), 7.0).dtype)", answer: "int64 float64", explain: "full infers dtype from fill_value." },
    { type: "short", id: "q5", prompt: "Explain to a teammate why sales.sum(axis=0) gives one number per store, not per day.", model_answer: "axis=0 is the days axis. Reducing along it combines all values down each column and removes that axis, leaving shape (3,): one total per store.", rubric: ["Identifies axis 0 as rows/days", "Says the reduced axis disappears", "States the result shape (3,)"] },
    { type: "task", id: "q6", prompt: "Build a 4-week × 5-weekday attendance array initialised to 0 as int8, then set every Friday to 1. Print shape, dtype and the array.", starter: "import numpy as np\n", hints: ["np.zeros with dtype=np.int8", "Fridays are column index 4: arr[:, 4] = 1"], solution: "import numpy as np\nattendance = np.zeros((4, 5), dtype=np.int8)\nattendance[:, 4] = 1\nprint(attendance.shape, attendance.dtype)\nprint(attendance)" },
  ],
};
