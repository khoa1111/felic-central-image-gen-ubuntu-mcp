#!/usr/bin/env python3
"""Static preview checks. Requires PyYAML. No Docker/host operations."""
from pathlib import Path
import yaml
root = Path(__file__).resolve().parents[2]
doc = yaml.safe_load((root / "compose.phase5b2a.yaml").read_text())
assert doc["name"] == "felic-ai-phase5b2a-connectivity"
services, networks = doc["services"], doc["networks"]
assert set(services) == {"openai", "gemini", "worker", "dispatcher"}
assert set(networks) == {"diagnostic_ingress", "admission", "dispatch"}
assert networks["admission"]["internal"] is True
assert networks["dispatch"]["internal"] is True
assert networks["diagnostic_ingress"]["internal"] is False
assert networks["diagnostic_ingress"]["enable_ipv6"] is False
assert networks["diagnostic_ingress"]["driver_opts"]["com.docker.network.bridge.host_binding_ipv4"] == "127.0.0.1"
assert len({n["name"] for n in networks.values()}) == 3
for name, port in [("gemini",18981),("openai",18982)]:
    s = services[name]
    assert set(s["networks"]) == {"diagnostic_ingress", "admission"}
    assert s["ports"] == [f"127.0.0.1:{port}:8080"]
    assert not s.get("volumes")
assert set(services["worker"]["networks"]) == {"admission", "dispatch"}
assert services["dispatcher"]["networks"] == ["dispatch"]
for name, expected in [("worker", {"/run/felic-operator", "/run/felic-internal"}), ("dispatcher", {"/run/felic-internal"})]:
    s = services[name]
    assert not s.get("ports")
    assert {m["target"] for m in s["volumes"]} == expected
    assert all(m["read_only"] and m["type"] == "bind" and m["bind"]["create_host_path"] is False for m in s["volumes"])
for name,s in services.items():
    assert s["read_only"] and s["cap_drop"] == ["ALL"]
    assert not s.get("privileged") and not s.get("network_mode")
    assert "no-new-privileges:true" in s["security_opt"]
    env=s["environment"]
    assert env == {"FELIC_CONNECT_MODE":"connectivity-fixture","FELIC_PAID_ENABLED":"false","FELIC_LIVE_NETWORK":"false","FELIC_CONNECT_ROLE":name}
    assert s["build"]["dockerfile"] == "Dockerfile.phase5b2a"
    assert s["mem_limit"] == "256m" and s["cpus"] == 0.5
    assert s["restart"] == "no"
print("Static Phase 5B.2A Compose topology PASS (not Docker or host validation).")
