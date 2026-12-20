from argparse import ArgumentParser
import csv
from datetime import datetime
from pathlib import Path
from queue import Queue, Empty
from time import monotonic

from zeroconf import IPVersion, ServiceBrowser, ServiceStateChange, Zeroconf

SERVICE = "_ssh._tcp.local."


def watch(interface, exclude, seconds, folder):
    events = Queue()

    def changed(zeroconf, service_type, name, state_change):
        events.put((name, state_change))

    baseline = set()
    candidates = {}
    path = folder / datetime.now().strftime("candidates-%Y%m%d-%H%M%S.csv")
    with Zeroconf(interfaces=[interface], ip_version=IPVersion.V4Only) as zc:
        browser = ServiceBrowser(zc, SERVICE, handlers=[changed])
        print(f"正在通过 {interface} 记录已有远程登录服务，请等 8 秒。", flush=True)
        start = monotonic()
        ready = False
        try:
            while not seconds or monotonic() - start < seconds:
                if not ready and monotonic() - start >= 8:
                    ready = True
                    print("现在可以在新 Mac 上打开远程登录。按 Ctrl+C 结束。", flush=True)
                    print("仅列出新出现的候选设备，需核对归属。", flush=True)
                try:
                    name, state = events.get(timeout=0.25)
                except Empty:
                    continue
                if not ready:
                    baseline.add(name)
                if name in baseline or state == ServiceStateChange.Removed:
                    continue
                info = zc.get_service_info(SERVICE, name, timeout=2000)
                if not info or info.port != 22:
                    continue
                ips = set(info.parsed_addresses(IPVersion.V4Only))
                if not ips or ips & exclude:
                    continue
                host = (info.server or "").rstrip(".")
                row = (host, ", ".join(sorted(ips)))
                if candidates.get(name) == row:
                    continue
                candidates[name] = row
                print(f"候选 {len(candidates)} 台   {host!r}   {row[1]}", flush=True)
                with path.open("w", encoding="utf-8-sig", newline="") as stream:
                    writer = csv.writer(stream)
                    writer.writerow(["主机名", "IPv4"])
                    for hostname, addresses in candidates.values():
                        safe = hostname if hostname[:1].isalnum() else "'" + hostname
                        writer.writerow([safe, addresses])
        except KeyboardInterrupt:
            pass
        finally:
            browser.cancel()
    print(f"本次共发现 {len(candidates)} 个候选服务。")
    if candidates:
        print(f"清单已保存到 {path}")


if __name__ == "__main__":
    parser = ArgumentParser()
    parser.add_argument("--interface", required=True)
    parser.add_argument("--exclude", action="append", default=[])
    parser.add_argument("--seconds", type=int, default=0)
    args = parser.parse_args()
    try:
        watch(args.interface, set(args.exclude), args.seconds, Path(__file__).resolve().parent)
    except OSError as error:
        raise SystemExit(f"登记失败，请检查网卡和清单文件是否可写。{error}")
