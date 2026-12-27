Terracotta (陶瓦联机) 0.4.2 runtime component
===========================================

UBL launches Terracotta as a separate local component. The executable is not
included in the UBL installer or portable archive: it is downloaded on first
use from the official release (with mirror fallbacks), checked against the
release SHA-256, and extracted under the launcher data directory:
  <launcher-home>/tools/terracotta/0.4.2/

Upstream: https://github.com/burningtnt/Terracotta
Release:  https://github.com/burningtnt/Terracotta/releases/tag/v0.4.2
License:  GNU Affero General Public License v3.0; see LICENSE-terracotta.txt

Terracotta's HTTP API is bound to 127.0.0.1 and used by UBL. UBL does not
bundle or modify the Terracotta executable.
