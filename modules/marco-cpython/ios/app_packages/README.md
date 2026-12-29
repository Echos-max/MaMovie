# MarcoMovie Python Spider packages

Place pure-Python packages required by Python Spider scripts in this directory.
The iOS build plugin copies this directory to `MarcoMovie.app/python/app_packages`,
and the embedded CPython runtime adds that location to `sys.path`.

Packages containing native extensions must be built specifically for the bundled
CPython 3.15.2 iOS runtime and supported device architectures. Ordinary desktop
wheels or Android `.so` files cannot be used here.

The built-in Spider compatibility layer currently provides:
- `base.spider.Spider` (minimal CatVod-style base class)
- a limited `requests`-compatible HTTP API backed by Python's `urllib`
- Python standard library modules included in the embedded CPython framework

It does not bundle `lxml`, `bs4`, `Crypto`, or arbitrary third-party packages.
