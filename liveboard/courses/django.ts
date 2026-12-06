import { board, cmap, code, compare, flow, process, quiz, table, timeline, tree, type Course } from "./kit.ts";

// Every runnable example is real Django (and Django REST framework) on an in-memory SQLite database. The hidden setup
// below replaces a project's settings.py and `manage.py migrate`; the code shown is what you'd write in the app files.
const DJ = `import django
from django.apps import AppConfig
from django.conf import settings
class LessonApp(AppConfig):  # this file (or notebook) acts as the app "lesson"
    name, label, path = __name__, "lesson", "."
settings.configure(SECRET_KEY="course-demo-only", ALLOWED_HOSTS=["testserver"], ROOT_URLCONF=__name__,
    INSTALLED_APPS=["django.contrib.contenttypes", "django.contrib.auth", "django.contrib.sessions",
                    "rest_framework", f"{__name__}.LessonApp"],
    MIDDLEWARE=["django.middleware.security.SecurityMiddleware", "django.contrib.sessions.middleware.SessionMiddleware",
                "django.middleware.common.CommonMiddleware", "django.middleware.csrf.CsrfViewMiddleware",
                "django.contrib.auth.middleware.AuthenticationMiddleware"],
    DATABASES={"default": {"ENGINE": "django.db.backends.sqlite3", "NAME": ":memory:"}},
    TEMPLATES=[{"BACKEND": "django.template.backends.django.DjangoTemplates"}], USE_TZ=True,
    DEFAULT_AUTO_FIELD="django.db.models.BigAutoField", PASSWORD_HASHERS=["django.contrib.auth.hashers.PBKDF2PasswordHasher"])
django.setup()
from django.core.management import call_command
call_command("migrate", verbosity=0, run_syncdb=True)
def create_tables():  # stands in for makemigrations + migrate: creates tables for new models only
    from django.apps import apps
    from django.db import connection
    existing = connection.introspection.table_names()
    with connection.schema_editor() as se:
        for m in apps.get_app_config("lesson").get_models():
            if m._meta.db_table not in existing: se.create_model(m)
urlpatterns = []
`;
const SHOP = `${DJ}
from django.db import models
class Author(models.Model):
    name = models.CharField(max_length=100)
    country = models.CharField(max_length=50)
    def __str__(self): return self.name
class Book(models.Model):
    title = models.CharField(max_length=200)
    author = models.ForeignKey(Author, on_delete=models.CASCADE, related_name="books")
    price = models.DecimalField(max_digits=6, decimal_places=2)
    year = models.IntegerField()
    in_stock = models.BooleanField(default=True)
    def __str__(self): return self.title
create_tables()
ruth = Author.objects.create(name="Ruth", country="UK")
kofi = Author.objects.create(name="Kofi", country="Ghana")
mei = Author.objects.create(name="Mei", country="China")
for t, a, p, y, s in [("Clean Tables", ruth, "25.00", 2021, True), ("Query Craft", ruth, "32.50", 2024, True),
                      ("Async Life", kofi, "18.00", 2023, False), ("Model Thinking", mei, "40.00", 2025, True),
                      ("Tiny APIs", kofi, "22.00", 2025, True)]:
    Book.objects.create(title=t, author=a, price=p, year=y, in_stock=s)
`;
const dj = (id: string, lines: [string, string][]) => code(`dj/${id}`, "python", lines, { setup: DJ });
const shop = (id: string, lines: [string, string][]) => code(`dj/${id}`, "python", lines, { setup: SHOP });
const sh = (id: string, lines: [string, string][]) => code(`dj/${id}`, "bash", lines, { run: false });

const course: Course = {
  id: "django",
  title: "Django: Production Web Apps and APIs in Python",
  category: "Web development",
  level: "Intermediate (after Python and SQL)",
  hours: 40,
  blurb: "Build database-backed web apps and REST APIs with Django 6 and Django REST framework: models and the ORM, views, templates, forms, authentication, security, testing and deployment — every example runs on real Django.",
  audience: "learners who can write Python functions and classes and basic SQL",
  prerequisites: ["python", "sql"],
  outcomes: [
    "Explain the request → URL → view → model → template → response cycle",
    "Design models, run migrations and query efficiently with the ORM (no N+1)",
    "Build pages with views, templates and validated forms",
    "Add login, permissions and Django's security protections",
    "Build and test a REST API with Django REST framework",
    "Deploy with PostgreSQL, a production server, static files and environment settings",
  ],
  tools: ["Python 3.13", "Django 6.1", "Django REST framework 3.18", "PostgreSQL", "pytest-django or Django's test runner", "Docker"],
  modules: [
    // ------------------------------------------------------------------------------------------------ module 1
    { id: "m1", title: "Refresher: the web and Django's shape", lessons: [
      { id: "dj-1-1", title: "Recap: HTTP, and what a framework does", minutes: 40,
        goals: ["Describe an HTTP request and response", "Name the Python and SQL skills Django builds on", "Trace a request through Django"],
        beats: [
          { title: "What you need to know first", say: [
              "From the Python course: functions, classes, dicts, decorators and imports. From the SQL course: tables, keys, joins and why indexes matter. Django builds directly on both.",
              "From the web: a browser sends an HTTP request (method + URL + headers + body) and gets a response (status code + headers + body — HTML or JSON).",
              "GET reads, POST creates, PUT/PATCH update, DELETE removes. Status codes: 2xx ok, 3xx redirect, 4xx your mistake, 5xx the server's.",
            ],
            visual: board("HTTP in one table", "Requests in, responses out.",
              table("Common requests", ["method", "path", "typical response"], [["GET", "/books/", "200 + HTML list"], ["GET", "/books/99/", "404 Not Found"], ["POST", "/books/", "302 redirect after create"], ["POST", "/api/books/", "201 + JSON"], ["DELETE", "/api/books/3/", "204 No Content"]])),
            terms: ["HTTP", "request", "response", "status code"] },
          { title: "The request's journey through Django", say: [
              "Django matches the URL to a view (a Python function or class). The view uses models to read or write the database, then renders a template or returns JSON.",
              "Middleware wraps every request: sessions, authentication, CSRF protection and security headers happen there.",
              "Django calls this Model–View–Template (MTV): it's the same idea as MVC with different names.",
            ],
            visual: board("Request cycle", "One trip through Django.",
              flow("Django request cycle", [["b", "Browser request", "start"], ["mw", "Middleware"], ["u", "urls.py: match path"], ["v", "View function/class"], ["m", "Model → database"], ["t", "Template → HTML"], ["r", "Response", "end"]],
                [["b", "mw"], ["mw", "u"], ["u", "v"], ["v", "m"], ["m", "v", "data"], ["v", "t"], ["t", "r"]])),
            check: quiz("In Django's MTV, where does the code that decides what to show for /books/ live?", ["The template", "The view", "The model", "settings.py"], 1,
              "urls.py maps /books/ to a view; the view fetches data via models and picks a template or JSON response.") },
        ] },
      { id: "dj-1-2", title: "Projects, apps and settings", minutes: 40,
        goals: ["Create a project and an app", "Know what each generated file does", "Keep secrets out of settings.py"],
        beats: [
          { title: "Start a project", say: [
              "A project is the whole site (settings, root URLs); apps are reusable feature folders (books, accounts, payments).",
              "manage.py is the command-line tool: runserver, makemigrations, migrate, createsuperuser, shell, test.",
            ],
            visual: board("From zero to running", "Create, add an app, migrate, run.",
              sh("startproject", [
                ["uv add django", "Or: pip install django (inside a virtual environment)."],
                ["django-admin startproject config .", "Project package `config` in the current folder."],
                ["python manage.py startapp books", "A new app folder `books/`."],
                ["# add \"books\" to INSTALLED_APPS in config/settings.py", "Django only sees registered apps."],
                ["python manage.py migrate", "Create the built-in tables (users, sessions…)."],
                ["python manage.py createsuperuser", "An admin account for /admin/."],
                ["python manage.py runserver", "Dev server on http://127.0.0.1:8000/"],
              ])),
            terms: ["project", "app", "manage.py", "INSTALLED_APPS"] },
          { title: "What's in the folders", say: [
              "settings.py configures everything: apps, database, middleware, templates, static files. Read secrets (SECRET_KEY, database password) from environment variables, never hard-code them.",
              "Each app has models.py, views.py, admin.py, tests.py and a migrations/ folder; you add urls.py, forms.py, serializers.py and templates/ as needed.",
            ],
            visual: board("Project layout", "Project config plus feature apps.",
              tree("Project layout", [["r", "mysite/"], ["m", "manage.py", "r"], ["c", "config/", "r"], ["s", "settings.py", "c"], ["u", "urls.py", "c"], ["w", "wsgi.py", "c"], ["b", "books/", "r"], ["bm", "models.py", "b"], ["bv", "views.py", "b"], ["bu", "urls.py", "b"], ["bt", "templates/", "b"], ["mg", "migrations/", "b"]])),
            check: quiz("Where should SECRET_KEY come from in production?", ["Hard-coded in settings.py", "An environment variable or secret manager", "The database", "A template"], 1,
              "Anything in the code ends up in Git history. Read it with os.environ (or a secrets manager) and keep it out of the repo.") },
        ] },
    ] },
    // ------------------------------------------------------------------------------------------------ module 2
    { id: "m2", title: "Models and the ORM", lessons: [
      { id: "dj-2-1", title: "Models and migrations", minutes: 50,
        goals: ["Define models with fields and relations", "Explain makemigrations vs migrate", "Create and read rows"],
        beats: [
          { title: "A model is a table", say: [
              "Each model class becomes a table; each field a column. Django adds an auto-incrementing id primary key.",
              "ForeignKey creates a many-to-one link (the SQL course's foreign key). on_delete says what happens to books when their author is deleted.",
              "In a real app this is books/models.py and `migrate` creates the tables; here create_tables() stands in for it.",
            ],
            visual: board("Models", "Python classes, SQL tables.",
              dj("models", [
                ["from django.db import models", ""],
                ["class Author(models.Model):", "Table: one row per author."],
                ["    name = models.CharField(max_length=100)", "VARCHAR column."],
                ["class Book(models.Model):", ""],
                ["    title = models.CharField(max_length=200)", ""],
                ["    author = models.ForeignKey(Author, on_delete=models.CASCADE,", "Many books → one author."],
                ["                               related_name=\"books\")", "author.books gives the reverse side."],
                ["    price = models.DecimalField(max_digits=6, decimal_places=2)", "Exact decimals for money."],
                ["create_tables()  # stands in for: python manage.py migrate", ""],
                ["ruth = Author.objects.create(name=\"Ruth\")", "INSERT a row and return the object."],
                ["Book.objects.create(title=\"Clean Tables\", author=ruth, price=\"25.00\")", ""],
                ["b = Book.objects.get(title=\"Clean Tables\")", "SELECT exactly one row."],
                ["print(b.id, b.title, b.author.name, b.price, ruth.books.count())", ""],
              ])),
            terms: ["model", "field", "ForeignKey", "on_delete", "objects"] },
          { title: "Migrations: version control for your schema", say: [
              "makemigrations compares your models with the last migration and writes a new migration file describing the change. migrate applies pending migrations to the database.",
              "Commit migration files to Git. Every developer and every server runs the same migrations, so databases stay in step.",
              "Before deploying, `python manage.py sqlmigrate books 0002` shows the exact SQL a migration will run.",
            ],
            visual: board("Migration workflow", "Change models → write migration → apply.",
              process("Change the schema safely", ["Edit models.py", "makemigrations", "Review the file", "Commit to Git", "migrate (dev, CI)", "migrate on deploy"], { current: 1 })),
            check: quiz("You added a field to a model, but the database has no new column. What did you forget?", ["Restart the browser", "makemigrations and migrate", "Edit the template", "Add it to urls.py"], 1,
              "Models describe the schema; only a migration (created by makemigrations, applied by migrate) changes the real database.") },
        ] },
      { id: "dj-2-2", title: "Querying with the ORM", minutes: 50,
        goals: ["Filter with field lookups", "Combine conditions with Q and compare columns with F", "Know that querysets are lazy"],
        beats: [
          { title: "filter, exclude, order_by", say: [
              "Book.objects.filter(…) returns a QuerySet — a query that hasn't run yet. Chaining adds SQL clauses; it runs when you loop, print or slice.",
              "Lookups use double underscores: price__lt (less than), title__icontains (case-insensitive contains), author__country (follow a relation, i.e. a JOIN).",
              "The shop data here: 3 authors and 5 books (see the notebook for the full setup).",
            ],
            visual: board("Field lookups", "Python keywords become SQL WHERE clauses.",
              shop("filter", [
                ["cheap = Book.objects.filter(price__lt=30, in_stock=True)", "WHERE price < 30 AND in_stock."],
                ["print(cheap.order_by(\"price\").values_list(\"title\", \"price\"))", "values_list: just these columns."],
                ["recent = Book.objects.filter(year__gte=2024).exclude(author__name=\"Kofi\")", "Follow the FK."],
                ["print([b.title for b in recent])", ""],
                ["print(Book.objects.filter(title__icontains=\"api\").first())", "LIKE, case-insensitive."],
                ["print(str(recent.query).split(\"WHERE\")[1])", "The WHERE clause Django generated (tables are named app_model)."],
              ])),
            terms: ["QuerySet", "lookup", "filter", "exclude", "lazy"] },
          { title: "Q, F and aggregation", say: [
              "Q objects build OR / NOT conditions: Q(a) | Q(b). F('field') refers to a column, so the database does the maths without loading rows into Python.",
              "aggregate() returns one dict of totals; annotate() adds a computed value to each row (GROUP BY in SQL).",
            ],
            visual: board("Q, F, aggregate, annotate", "Let the database do the work.",
              shop("q-f", [
                ["from django.db.models import Q, F, Avg, Count, Sum", ""],
                ["either = Book.objects.filter(Q(year=2021) | Q(price__gt=35))", "OR condition."],
                ["print(sorted(b.title for b in either))", ""],
                ["Book.objects.filter(author__name=\"Ruth\").update(price=F(\"price\") + 1)", "UPDATE … SET price = price + 1."],
                ["print(Book.objects.aggregate(avg=Avg(\"price\"), n=Count(\"id\")))", "One dict for the whole table."],
                ["per_author = Author.objects.annotate(n=Count(\"books\"), total=Sum(\"books__price\"))", "GROUP BY."],
                ["for a in per_author.order_by(\"-n\", \"name\"):", "- means descending."],
                ["    print(a.name, a.n, a.total)", ""],
              ])),
            check: quiz("When does `qs = Book.objects.filter(year=2025)` hit the database?", ["Immediately", "When you iterate, print, slice or count it", "Never", "At server start"], 1,
              "QuerySets are lazy: building and chaining them is free; the query runs when results are needed.") },
        ] },
      { id: "dj-2-3", title: "Relations and performance: the N+1 problem", minutes: 50,
        goals: ["Spot the N+1 query problem", "Fix it with select_related and prefetch_related", "Add indexes and constraints in Meta"],
        beats: [
          { title: "N+1: the most common Django slowdown", say: [
              "Looping over books and reading book.author fires one extra query per book: 1 query for the list + N for the authors.",
              "select_related follows ForeignKeys with a JOIN (one query). prefetch_related handles reverse and many-to-many relations with one extra query.",
              "We count the queries with Django's own test helper — use django-debug-toolbar to see this during development.",
            ],
            visual: board("N+1 vs select_related", "Same output, far fewer queries.",
              shop("n-plus-1", [
                ["from django.db import connection", ""],
                ["from django.test.utils import CaptureQueriesContext", "Records every SQL query."],
                ["with CaptureQueriesContext(connection) as slow:", ""],
                ["    names = [b.author.name for b in Book.objects.all()]", "1 + one per book."],
                ["with CaptureQueriesContext(connection) as fast:", ""],
                ["    names = [b.author.name for b in Book.objects.select_related(\"author\")]", "One JOIN."],
                ["with CaptureQueriesContext(connection) as rev:", ""],
                ["    counts = [len(a.books.all()) for a in Author.objects.prefetch_related(\"books\")]", ""],
                ["print(len(slow), len(fast), len(rev))", "Queries used by each approach."],
              ])),
            terms: ["N+1 queries", "select_related", "prefetch_related"] },
          { title: "Indexes and constraints in Meta", say: [
              "The SQL course's lessons apply: index what you filter and sort on often, and let the database enforce rules.",
              "Meta.indexes and Meta.constraints turn into real indexes and CHECK/UNIQUE constraints through migrations.",
            ],
            visual: board("Model Meta", "Database rules declared in Python.",
              dj("meta", [
                ["from django.db import models, IntegrityError", ""],
                ["class Product(models.Model):", ""],
                ["    sku = models.CharField(max_length=20, unique=True)", "UNIQUE constraint + index."],
                ["    price = models.DecimalField(max_digits=8, decimal_places=2)", ""],
                ["    class Meta:", ""],
                ["        indexes = [models.Index(fields=[\"price\"])]", "Speeds up filtering/sorting by price."],
                ["        constraints = [models.CheckConstraint(", "Enforced by the database itself."],
                ["            condition=models.Q(price__gte=0), name=\"price_not_negative\")]", ""],
                ["create_tables()", ""],
                ["Product.objects.create(sku=\"A1\", price=\"9.99\")", ""],
                ["try:", ""],
                ["    Product.objects.create(sku=\"B2\", price=\"-1\")", "Breaks the CHECK constraint."],
                ["except IntegrityError as e:", ""],
                ["    print(\"refused:\", e)", ""],
              ])),
            check: quiz("A page lists 50 orders and shows each order's customer name. It makes 51 queries. Fix?", ["prefetch_related('customer')", "select_related('customer')", "Add more RAM", "Use .all() twice"], 1,
              "Order → customer is a ForeignKey, so select_related joins it into the first query: 1 query instead of 51.") },
        ] },
    ] },
    // ------------------------------------------------------------------------------------------------ module 3
    { id: "m3", title: "Views, URLs and templates", lessons: [
      { id: "dj-3-1", title: "URLs and views", minutes: 45,
        goals: ["Map URL patterns to views", "Return HTML, JSON and 404s", "Test views with the test client"],
        beats: [
          { title: "Function views", say: [
              "A view takes a request and returns a response. path() patterns capture parts of the URL with converters like <int:pk>.",
              "get_object_or_404 turns 'not found' into a proper 404 response instead of a crash.",
              "Django's test Client sends fake requests through the whole stack — the fastest way to check a view works.",
            ],
            visual: board("URLs → views", "Two endpoints, tested.",
              shop("views", [
                ["from django.http import JsonResponse", ""],
                ["from django.shortcuts import get_object_or_404", ""],
                ["from django.urls import path", ""],
                ["def book_list(request):", ""],
                ["    books = Book.objects.filter(in_stock=True).order_by(\"title\")", ""],
                ["    return JsonResponse({\"books\": [b.title for b in books]})", ""],
                ["def book_detail(request, pk: int):", "pk comes from the URL."],
                ["    b = get_object_or_404(Book, pk=pk)", "Missing → 404."],
                ["    return JsonResponse({\"title\": b.title, \"author\": b.author.name})", ""],
                ["urlpatterns = [path(\"books/\", book_list), path(\"books/<int:pk>/\", book_detail)]", ""],
                ["from django.test import Client", "Normally used inside tests.py."],
                ["c = Client()", ""],
                ["print(c.get(\"/books/\").json())", ""],
                ["print(c.get(\"/books/2/\").json(), c.get(\"/books/99/\").status_code)", ""],
              ])),
            terms: ["view", "path()", "URL converter", "get_object_or_404", "test client"] },
          { title: "Class-based and generic views", say: [
              "Class-based views (CBVs) organise code by HTTP method: get(), post(). Generic views (ListView, DetailView, CreateView…) do common jobs with a few settings.",
              "Use function views when logic is unusual; generic views when the page is standard CRUD.",
            ],
            visual: board("Function vs class-based views", "Both are first-class in Django.",
              compare("Two styles", ["Function views", ["Plain Python, explicit", "Easy to read and test", "if request.method == 'POST'", "Great for custom logic"]],
                ["Class-based / generic", ["One method per HTTP verb", "ListView, DetailView, CreateView", "Less code for CRUD pages", "Mixins add login, permissions"]])),
            check: quiz("Your URL is path('books/<int:pk>/', view). What happens for /books/abc/?", ["The view gets pk='abc'", "No pattern matches, so Django returns 404", "500 error", "It redirects to /books/"], 1,
              "The int converter only matches digits; with no matching pattern Django returns 404 before any view runs.") },
        ] },
      { id: "dj-3-2", title: "Templates", minutes: 45,
        goals: ["Render variables, loops and conditions", "Use filters and template inheritance", "Explain auto-escaping"],
        beats: [
          { title: "Template language", say: [
              "{{ variable }} prints a value; {% tag %} runs logic (for, if, url, block). Filters transform values: {{ price|floatformat:2 }}.",
              "Templates are deliberately limited: heavy logic belongs in the view.",
              "Auto-escaping: user text like <script> is shown as text, not run. That blocks most cross-site scripting (XSS).",
            ],
            visual: board("Templates", "Data in, HTML out — safely.",
              shop("templates", [
                ["from django.template import Context, Template", ""],
                ["t = Template(", "Normally a file: books/templates/books/list.html"],
                ["    \"{% for b in books %}{{ forloop.counter }}. {{ b.title|upper }} \"", "Loop + filter."],
                ["    \"({{ b.price|floatformat:0 }}){% if not b.in_stock %} - sold out{% endif %}\\n\"", ""],
                ["    \"{% empty %}No books.{% endfor %}Note: {{ note }}\")", "{% empty %} when the list is empty."],
                ["books = Book.objects.order_by(\"year\")[:3]", ""],
                ["print(t.render(Context({\"books\": books, \"note\": \"<script>x</script>\"})))", "Escaped!"],
              ])),
            terms: ["template", "filter", "auto-escaping", "XSS"] },
          { title: "Inheritance: one layout, many pages", say: [
              "base.html defines the page skeleton with {% block content %}{% endblock %}. Each page {% extends \"base.html\" %} and fills the blocks.",
              "Django 6.0 added template partials ({% partialdef %}) — reusable named fragments, handy for HTMX-style partial page updates.",
            ],
            visual: board("Template inheritance", "Change the layout once, every page follows.",
              tree("Templates", [["b", "base.html"], ["h", "nav + footer", "b"], ["c", "block content", "b"], ["l", "book_list.html", "c"], ["d", "book_detail.html", "c"], ["f", "book_form.html", "c"]])),
            check: quiz("A user enters the name `<b>Hi</b>`. A template shows {{ name }}. What appears?", ["Bold 'Hi'", "The literal text <b>Hi</b>", "Nothing", "A server error"], 1,
              "Auto-escaping turns < and > into &lt; and &gt;, so the browser shows the text instead of interpreting it as HTML.") },
        ] },
    ] },
    // ------------------------------------------------------------------------------------------------ module 4
    { id: "m4", title: "Forms and the admin", lessons: [
      { id: "dj-4-1", title: "Forms and validation", minutes: 50,
        goals: ["Validate input with a ModelForm", "Add custom validation", "Follow the POST-redirect-GET pattern"],
        beats: [
          { title: "ModelForm validates for you", say: [
              "A ModelForm builds form fields from a model and validates submitted data against the field types and limits.",
              "is_valid() runs all checks; cleaned_data holds converted values; errors holds messages per field.",
              "clean_<field>() methods add your own rules. Never trust input from the browser — validate on the server.",
            ],
            visual: board("ModelForm", "Validate, then save.",
              shop("forms", [
                ["from django import forms", ""],
                ["class BookForm(forms.ModelForm):", ""],
                ["    class Meta:", ""],
                ["        model = Book", "Fields and rules come from the model."],
                ["        fields = [\"title\", \"author\", \"price\", \"year\"]", "Only these can be set by users."],
                ["    def clean_year(self):", "Custom rule for one field."],
                ["        y = self.cleaned_data[\"year\"]", ""],
                ["        if y > 2030: raise forms.ValidationError(\"Year is in the future.\")", ""],
                ["        return y", ""],
                ["bad = BookForm({\"title\": \"\", \"author\": 1, \"price\": \"abc\", \"year\": 2099})", "Like request.POST."],
                ["print(bad.is_valid(), {f: e[0] for f, e in bad.errors.items()})", ""],
                ["good = BookForm({\"title\": \"Forms 101\", \"author\": 1, \"price\": \"15\", \"year\": 2026})", ""],
                ["print(good.is_valid(), good.save(), Book.objects.count())", "save() inserts the row."],
              ])),
            terms: ["ModelForm", "is_valid", "cleaned_data", "validation"] },
          { title: "The form view pattern", say: [
              "GET shows an empty form. POST validates: if valid, save and redirect; if not, show the form again with errors.",
              "Redirecting after a successful POST stops a browser refresh from submitting the form twice.",
            ],
            visual: board("POST-redirect-GET", "The standard form flow.",
              flow("Form view", [["r", "Request", "start"], ["m", "Method?", "decision"], ["e", "Show empty form", "end"], ["v", "form.is_valid()?", "decision"], ["s", "Save, then redirect", "end"], ["x", "Re-show form with errors", "end"]],
                [["r", "m"], ["m", "e", "GET"], ["m", "v", "POST"], ["v", "s", "yes"], ["v", "x", "no"]])),
            check: quiz("Why list `fields` explicitly in a ModelForm instead of using all fields?", ["It's faster", "So users can't set fields they shouldn't (like is_staff or price overrides)", "Django requires alphabetical order", "Templates need it"], 1,
              "An explicit allow-list prevents 'mass assignment': extra POST fields can't change data you didn't intend to expose.") },
        ] },
      { id: "dj-4-2", title: "The admin site", minutes: 30,
        goals: ["Register models in the admin", "Customise list pages", "Know when the admin is (and isn't) the right tool"],
        beats: [
          { title: "A back office for free", say: [
              "Django's admin generates a full CRUD interface from your models for staff users — a big reason teams pick Django.",
              "list_display, list_filter, search_fields and autocomplete_fields make it fast to use; it respects Django's permissions.",
            ],
            visual: board("admin.py", "A few lines, a full back office.",
              code("dj/admin", "python", [
                ["from django.contrib import admin", ""],
                ["from .models import Book", ""],
                ["@admin.register(Book)", "Show Book in /admin/."],
                ["class BookAdmin(admin.ModelAdmin):", ""],
                ["    list_display = [\"title\", \"author\", \"price\", \"in_stock\"]", "Columns on the list page."],
                ["    list_filter = [\"in_stock\", \"year\"]", "Sidebar filters."],
                ["    search_fields = [\"title\", \"author__name\"]", "Search box across a relation."],
                ["    autocomplete_fields = [\"author\"]", "Searchable dropdown for large tables."],
              ], { run: false })),
            terms: ["admin", "ModelAdmin", "list_display"] },
          { title: "Admin for staff, not customers", say: [
              "The admin is for trusted staff managing data. Customer-facing pages need your own views and templates.",
              "Protect it: strong passwords and 2FA for staff, and consider moving it off the /admin/ URL.",
            ],
            visual: board("Who uses what", "Pick the right interface.",
              compare("Interfaces", ["Django admin", ["Staff and editors", "Generated from models", "Minutes to set up", "Limited custom UX"]],
                ["Your own views", ["Customers and public", "Full design control", "More code", "Your brand and flows"]])),
            check: quiz("Which is the best use of the Django admin?", ["The public checkout page", "Staff editing product data", "A mobile app's API", "Marketing landing pages"], 1,
              "The admin is a trusted internal tool; public-facing features need purpose-built views.") },
        ] },
    ] },
    // ------------------------------------------------------------------------------------------------ module 5
    { id: "m5", title: "Authentication and security", lessons: [
      { id: "dj-5-1", title: "Users, login and permissions", minutes: 50,
        goals: ["Create users with hashed passwords", "Protect views with login_required", "Check permissions and groups"],
        beats: [
          { title: "Users and passwords", say: [
              "django.contrib.auth gives you users, groups, permissions and login/logout views. Passwords are stored as salted hashes, never as text.",
              "authenticate() checks a username and password; login() starts a session. Start projects with a custom user model (AbstractUser) so you can add fields later.",
            ],
            visual: board("Auth basics", "Hashed passwords, protected views.",
              dj("auth", [
                ["from django.contrib.auth import authenticate", ""],
                ["from django.contrib.auth.decorators import login_required", ""],
                ["from django.contrib.auth.models import User", ""],
                ["from django.http import HttpResponse", ""],
                ["from django.test import Client", ""],
                ["from django.urls import path", ""],
                ["u = User.objects.create_user(\"demo\", password=\"correct-horse-battery\")", "Hashes it."],
                ["print(u.password.split(\"$\")[0], authenticate(username=\"demo\", password=\"nope\"))", ""],
                ["@login_required", "Anonymous users get redirected to the login page."],
                ["def dashboard(request):", ""],
                ["    return HttpResponse(f\"Hello {request.user.username}\")", ""],
                ["urlpatterns = [path(\"dashboard/\", dashboard)]", ""],
                ["c = Client()", ""],
                ["print(c.get(\"/dashboard/\").status_code, c.get(\"/dashboard/\")[\"Location\"])", "Redirect."],
                ["c.force_login(u)", "Tests can log in without a password."],
                ["print(c.get(\"/dashboard/\").content.decode())", ""],
              ])),
            terms: ["authentication", "password hashing", "session", "login_required"] },
          { title: "Authorisation: who may do what", say: [
              "Authentication asks 'who are you?'; authorisation asks 'are you allowed?'.",
              "Each model gets add/change/delete/view permissions. Put users in groups (Editors, Support) and check with user.has_perm or @permission_required.",
              "Always also check ownership: a user may edit their own orders, not everyone's (filter querysets by request.user).",
            ],
            visual: board("Auth layers", "Identity, then permission, then ownership.",
              process("Every protected request", ["Logged in?", "Has permission?", "Owns the object?", "Do the action", "Log it"], { current: 0 })),
            check: quiz("Users can view /orders/<id>/ for any id by changing the number. What's missing?", ["HTTPS", "An ownership check (filter by request.user)", "A faster database", "Template inheritance"], 1,
              "Being logged in isn't enough; fetch with Order.objects.filter(user=request.user) or check owner, else it's an IDOR vulnerability.") },
        ] },
      { id: "dj-5-2", title: "Security protections and the deploy checklist", minutes: 45,
        goals: ["Explain CSRF, XSS and SQL injection protections", "See CSRF protection reject a forged POST", "Run the deployment checklist"],
        beats: [
          { title: "Protections switched on by default", say: [
              "CSRF: a hidden token proves a form came from your site; Django rejects POSTs without it ({% csrf_token %} in forms).",
              "XSS: templates auto-escape. SQL injection: the ORM always uses parameters. Clickjacking: X-Frame-Options header.",
              "Watch: the same POST is rejected without a CSRF token (403) when checks are enforced, as in a real browser.",
            ],
            visual: board("CSRF in action", "Forged form posts are rejected.",
              dj("csrf", [
                ["from django.http import HttpResponse", ""],
                ["from django.test import Client", ""],
                ["from django.urls import path", ""],
                ["def transfer(request):", "A state-changing view."],
                ["    return HttpResponse(\"moved money\")", ""],
                ["urlpatterns = [path(\"transfer/\", transfer)]", ""],
                ["browser = Client(enforce_csrf_checks=True)", "Behave like a real browser session."],
                ["print(browser.post(\"/transfer/\", {\"to\": \"attacker\"}).status_code)", "No token → 403."],
              ])),
            terms: ["CSRF", "XSS", "SQL injection", "clickjacking"] },
          { title: "The production checklist", say: [
              "`python manage.py check --deploy` warns about unsafe settings. Fix every warning before going live.",
              "Django 6.0 added built-in Content Security Policy support (a header that limits where scripts can load from) — another layer against XSS.",
            ],
            visual: board("Deploy settings", "Never ship development settings.",
              table("Production settings", ["setting", "production value"], [["DEBUG", "False"], ["SECRET_KEY", "From environment, long, random"], ["ALLOWED_HOSTS", "Your domain(s) only"], ["SECURE_SSL_REDIRECT", "True (HTTPS only)"], ["SESSION_COOKIE_SECURE", "True"], ["CSRF_COOKIE_SECURE", "True"], ["SECURE_HSTS_SECONDS", "e.g. 31536000 once HTTPS works"]])),
            check: quiz("Why must DEBUG be False in production?", ["It's slower", "Error pages would expose code, settings and data to anyone", "Templates stop working", "Migrations fail"], 1,
              "DEBUG error pages show stack traces, local variables and settings — a gift to attackers.") },
        ] },
    ] },
    // ------------------------------------------------------------------------------------------------ module 6
    { id: "m6", title: "REST APIs with Django REST framework", lessons: [
      { id: "dj-6-1", title: "Serializers", minutes: 45,
        goals: ["Convert models to JSON with a serializer", "Validate incoming JSON", "Add field-level rules"],
        beats: [
          { title: "Serializers: forms for JSON", say: [
              "A DRF serializer turns model instances into JSON-ready dicts and validates incoming JSON — like a ModelForm for APIs.",
              "Mobile apps, React front ends and other services all talk to your backend this way.",
            ],
            visual: board("ModelSerializer", "Out: objects → JSON. In: JSON → validated data.",
              shop("serializers", [
                ["from rest_framework import serializers", ""],
                ["class BookSerializer(serializers.ModelSerializer):", ""],
                ["    author_name = serializers.CharField(source=\"author.name\", read_only=True)", ""],
                ["    class Meta:", ""],
                ["        model = Book", ""],
                ["        fields = [\"id\", \"title\", \"author\", \"author_name\", \"price\", \"year\"]", ""],
                ["    def validate_price(self, value):", "Field-level rule."],
                ["        if value <= 0: raise serializers.ValidationError(\"Must be positive.\")", ""],
                ["        return value", ""],
                ["print(BookSerializer(Book.objects.get(pk=1)).data)", "Object → dict."],
                ["s = BookSerializer(data={\"title\": \"X\", \"author\": 9, \"price\": \"-2\", \"year\": 2026})", ""],
                ["print(s.is_valid(), {k: str(v[0]) for k, v in s.errors.items()})", "Validation errors."],
              ])),
            terms: ["Django REST framework", "serializer", "validation"] },
          { title: "API design basics", say: [
              "Use nouns for resources and HTTP methods for actions: GET /api/books/, POST /api/books/, PATCH /api/books/3/.",
              "Return the right status codes (201 created, 400 invalid, 401/403 auth, 404 missing), paginate lists, and version the API when you break compatibility.",
            ],
            visual: board("REST endpoints", "One resource, five operations.",
              table("Book API", ["method", "path", "does", "status"], [["GET", "/api/books/", "List (paginated)", "200"], ["POST", "/api/books/", "Create", "201"], ["GET", "/api/books/3/", "Read one", "200 / 404"], ["PATCH", "/api/books/3/", "Update fields", "200 / 400"], ["DELETE", "/api/books/3/", "Delete", "204"]])),
            check: quiz("A client sends a book with price -2. What should the API return?", ["200 with the book", "400 with an error message for price", "500", "404"], 1,
              "Invalid input is the client's mistake: 400 Bad Request with field errors so the client can fix it.") },
        ] },
      { id: "dj-6-2", title: "ViewSets, routers, permissions and API tests", minutes: 50,
        goals: ["Build CRUD endpoints with a ModelViewSet and router", "Restrict writes with permissions", "Test the API with APIClient"],
        beats: [
          { title: "A full CRUD API in a few lines", say: [
              "A ModelViewSet provides list, create, retrieve, update and delete; a router generates the URLs.",
              "IsAuthenticatedOrReadOnly lets anyone read but only logged-in users write. Watch the anonymous POST get refused.",
            ],
            visual: board("ViewSet + router", "CRUD endpoints, tested.",
              shop("viewset", [
                ["from rest_framework import permissions, routers, serializers, viewsets", ""],
                ["from rest_framework.test import APIClient", ""],
                ["from django.contrib.auth.models import User", ""],
                ["class BookSerializer(serializers.ModelSerializer):", ""],
                ["    class Meta: model, fields = Book, [\"id\", \"title\", \"author\", \"price\", \"year\"]", ""],
                ["class BookViewSet(viewsets.ModelViewSet):", "list/create/retrieve/update/destroy."],
                ["    queryset = Book.objects.select_related(\"author\").order_by(\"id\")", "No N+1."],
                ["    serializer_class = BookSerializer", ""],
                ["    permission_classes = [permissions.IsAuthenticatedOrReadOnly]", "Read: anyone. Write: logged in."],
                ["router = routers.DefaultRouter()", ""],
                ["router.register(\"api/books\", BookViewSet)", "Generates the URL patterns."],
                ["urlpatterns = router.urls", ""],
                ["api, new = APIClient(), {\"title\": \"DRF\", \"author\": 1, \"price\": \"30\", \"year\": 2026}", ""],
                ["print(api.get(\"/api/books/\").status_code, api.post(\"/api/books/\", new).status_code)", ""],
                ["api.force_authenticate(User.objects.create_user(\"editor\"))", "Log in for the test."],
                ["print(api.post(\"/api/books/\", new, format=\"json\").json())", "201 Created."],
              ])),
            terms: ["ModelViewSet", "router", "permission_classes", "APIClient"] },
          { title: "Authentication options for APIs", say: [
              "Same-site browser apps can use Django's session cookies (with CSRF). Mobile and third-party clients use tokens: DRF tokens, JWT (djangorestframework-simplejwt), or OAuth.",
              "Add throttling (rate limits) and pagination settings in REST_FRAMEWORK in settings.py; document the API with OpenAPI (drf-spectacular).",
            ],
            visual: board("API auth", "Pick by client type.",
              compare("API authentication", ["Session + CSRF", ["Your own web front end", "Same domain", "Built into Django", "Logout is easy"]],
                ["Token / JWT", ["Mobile apps, other servers", "Sent in Authorization header", "simplejwt, DRF tokens", "Plan rotation and expiry"]])),
            check: quiz("Anonymous users get 401/403 on POST but 200 on GET. Which permission class does that?", ["AllowAny", "IsAuthenticated", "IsAuthenticatedOrReadOnly", "IsAdminUser"], 2,
              "IsAuthenticatedOrReadOnly allows safe methods (GET, HEAD, OPTIONS) for everyone and requires login for writes.") },
        ] },
    ] },
    // ------------------------------------------------------------------------------------------------ module 7
    { id: "m7", title: "Testing, deployment and the ecosystem", lessons: [
      { id: "dj-7-1", title: "Testing Django apps", minutes: 45,
        goals: ["Write TestCase tests with the client", "Isolate each test with a fresh database state", "Decide what to test"],
        beats: [
          { title: "TestCase", say: [
              "django.test.TestCase wraps each test in a transaction and rolls it back, so tests don't affect each other.",
              "setUpTestData creates shared rows once per class — much faster than recreating them for every test.",
              "Here we run the test class programmatically; in a project you'd run `python manage.py test` or `pytest` with pytest-django.",
            ],
            visual: board("Django tests", "Each test starts clean.",
              shop("testcase", [
                ["import unittest", ""],
                ["from django.test import TestCase", ""],
                ["class BookTests(TestCase):", ""],
                ["    @classmethod", ""],
                ["    def setUpTestData(cls):", "Runs once for the class."],
                ["        cls.author = Author.objects.create(name=\"Test\", country=\"IN\")", ""],
                ["    def test_create(self):", ""],
                ["        Book.objects.create(title=\"T\", author=self.author, price=1, year=2026)", ""],
                ["        self.assertEqual(self.author.books.count(), 1)", ""],
                ["    def test_isolated(self):", "The book from test_create is gone."],
                ["        self.assertEqual(self.author.books.count(), 0)", ""],
                ["r = unittest.TextTestRunner(stream=open(\"/dev/null\", \"w\")).run(", "Run quietly…"],
                ["    unittest.defaultTestLoader.loadTestsFromTestCase(BookTests))", ""],
                ["print(r.testsRun, \"tests,\", len(r.failures) + len(r.errors), \"failures\")", "…and report."],
              ])),
            terms: ["TestCase", "setUpTestData", "pytest-django"] },
          { title: "What to test", say: [
              "Test your logic, not Django's: permissions, validation rules, querysets that filter by user, and each API endpoint's status codes.",
              "Run tests in CI on every push, against PostgreSQL if that's what production uses.",
            ],
            visual: board("Testing priorities", "Highest risk first.",
              table("Test these", ["what", "example"], [["Permissions", "Other users get 403/404"], ["Validation", "Negative price rejected"], ["Business rules", "Stock never below zero"], ["API contract", "Fields and status codes"], ["Query counts", "assertNumQueries on lists"]])),
            check: quiz("Why does test_isolated see 0 books even though test_create added one?", ["Tests run in random order", "TestCase rolls back each test's changes", "SQLite forgets data", "count() is cached"], 1,
              "Each test runs inside a transaction that is rolled back at the end, so every test starts from the same state.") },
        ] },
      { id: "dj-7-2", title: "Deployment", minutes: 50,
        goals: ["Describe a production Django setup", "Serve static files and run migrations on deploy", "Containerise the app"],
        beats: [
          { title: "Production architecture", say: [
              "runserver is for development only. In production a WSGI server (Gunicorn) or ASGI server (Uvicorn, Daphne) runs Django behind a reverse proxy or platform load balancer that handles HTTPS.",
              "Use PostgreSQL, store uploads in object storage (S3-compatible), and serve static files with WhiteNoise or a CDN after `collectstatic`.",
            ],
            visual: board("Production setup", "Each piece has one job.",
              flow("Production Django", [["u", "Users (HTTPS)", "start"], ["p", "Load balancer / proxy"], ["g", "Gunicorn / Uvicorn workers"], ["d", "Django app"], ["db", "PostgreSQL"], ["s", "Object storage + CDN"], ["q", "Task worker (background jobs)"]],
                [["u", "p"], ["p", "g"], ["g", "d"], ["d", "db"], ["d", "s"], ["d", "q"]])),
            terms: ["Gunicorn", "Uvicorn", "WSGI", "ASGI", "collectstatic", "WhiteNoise"] },
          { title: "A container and a release process", say: [
              "A Dockerfile pins the Python version and dependencies so every environment runs the same thing (see the DevOps course).",
              "Release steps: build image → run tests → migrate → collectstatic → start new workers → health check → switch traffic.",
            ],
            visual: board("Dockerfile", "The app as a portable image.",
              code("dj/dockerfile", "dockerfile", [
                ["FROM python:3.13-slim", "Small official base image."],
                ["WORKDIR /app", ""],
                ["COPY requirements.txt .", "Copy deps first: Docker caches this layer."],
                ["RUN pip install --no-cache-dir -r requirements.txt", ""],
                ["COPY . .", "Then the code."],
                ["RUN python manage.py collectstatic --noinput", "Gather static files."],
                ["ENV DJANGO_SETTINGS_MODULE=config.settings", "Secrets come at runtime, not here."],
                ["CMD [\"gunicorn\", \"config.wsgi\", \"--bind\", \"0.0.0.0:8000\", \"--workers\", \"3\"]", ""],
              ], { run: false })),
            check: quiz("When should `migrate` run in a deployment?", ["Never in production", "As a release step before new code serves traffic", "On every request", "Only on developers' laptops"], 1,
              "Apply migrations once per release, before (or as) the new version starts, with backward-compatible changes so old workers keep working.") },
        ] },
      { id: "dj-7-3", title: "Async, background tasks, caching and the ecosystem", minutes: 45,
        goals: ["Know when to use async views", "Move slow work to background tasks", "Cache expensive results"],
        beats: [
          { title: "Async views and background tasks", say: [
              "Django supports async views (async def) under ASGI — useful when a view waits on external APIs, such as an AI model.",
              "Slow jobs (emails, reports, AI calls) shouldn't block a request. Django 6.0 added a built-in Tasks framework (django.tasks) to define and enqueue background tasks; Celery and RQ remain common workers.",
              "Caching (Redis or Memcached via Django's cache framework) stores expensive results: per view, per fragment or per value.",
            ],
            visual: board("Keep requests fast", "Do slow work elsewhere.",
              cmap("Fast responses", ["async views for API waits", "background tasks", "Celery / RQ workers", "cache with Redis", "select_related", "database indexes", "pagination"], "Performance toolbox")),
            terms: ["async view", "background task", "Celery", "Redis", "cache"] },
          { title: "Django's place today", say: [
              "Django powers large sites (Instagram started on it) and is a top choice when you need an admin, auth, ORM and security out of the box.",
              "FastAPI is popular for API-only and AI services; Flask for tiny apps. Many teams pair Django with React or with HTMX for interactive pages.",
            ],
            visual: board("Python web frameworks", "Batteries included vs minimal.",
              table("Framework choice", ["framework", "strength", "typical use"], [["Django", "Admin, ORM, auth, security", "Full products, back offices"], ["Django + DRF", "Mature REST tooling", "APIs for web and mobile"], ["FastAPI", "Async, typed, auto docs", "APIs, AI/ML services"], ["Flask", "Minimal, flexible", "Small apps, prototypes"]])),
            check: quiz("A view calls an AI API that takes 20 seconds to generate a report. Best approach?", ["Make users wait 20 s", "Enqueue a background task and show progress", "Increase the timeout to 5 minutes", "Cache the request"], 1,
              "Long jobs belong in a background worker; the request returns immediately and the page polls or is notified when the report is ready.") },
        ] },
    ] },
  ],
};
export default course;
