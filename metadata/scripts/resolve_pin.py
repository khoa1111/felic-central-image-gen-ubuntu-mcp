#!/usr/bin/env python3
"""Resolve exactly one provider's fixed hostname. DNS only, no API request."""
import sys, socket, ipaddress, time, json
from pathlib import Path
HOSTS={'openai':'api.openai.com','gemini':'generativelanguage.googleapis.com'}
if len(sys.argv)!=3 or sys.argv[1] not in HOSTS:
    raise SystemExit('BLOCKED: pin arguments')
provider=sys.argv[1]
try:
    rows=socket.getaddrinfo(HOSTS[provider],443,socket.AF_INET,socket.SOCK_STREAM,socket.IPPROTO_TCP)
    addresses={ipaddress.IPv4Address(row[4][0]) for row in rows}
    if not addresses or any(not a.is_global or a.is_multicast or a.is_reserved for a in addresses):
        raise ValueError()
    # One deterministic IP; no alternate address fallback, no stored credentials.
    addr=str(sorted(addresses)[0])
    data={'version':1,'provider':provider,'ipv4':addr,'created_ms':int(time.time()*1000)}
    with Path(sys.argv[2]).open('x') as file:json.dump(data,file);file.write('\n')
except Exception:
    raise SystemExit('BLOCKED: public IPv4 pin unavailable')
print(f'{provider}: fresh public IPv4 pin prepared (DNS only).')
