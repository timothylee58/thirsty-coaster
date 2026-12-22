"""Local ESP32 stand-in. Positive drops are drinks, rises are refills."""

import argparse
import os
import random
import time
import requests


def classify(before, after):
    return before - after if before - after > 10 else 0


def simulate(api):
    weight = 500
    tick = 0
    while True:
        try:
            # Lift every 30 seconds, then drink or refill on put-down.
            if tick and tick % 6 == 0:
                if weight < 120:
                    weight = 500
                else:
                    amount = random.randint(40, 120)
                    requests.post(api + "/sip", json={"amount_ml": amount}, timeout=2).raise_for_status()
                    weight -= amount
            reading = dict(weight_ml=weight, temp_c=30.5, humidity=72, lifted=tick % 6 == 5)
            requests.post(api + "/telemetry", json=reading, timeout=2).raise_for_status()
            status = requests.get(api + "/status", timeout=2)
            status.raise_for_status()
            print(status.json())
        except requests.RequestException as error:
            print("Connection issue:", error)
        tick += 1
        time.sleep(5)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--url", default="http://127.0.0.1:" + os.getenv("PORT", "5000")
    )
    parser.add_argument("--temp", type=float, default=29.5)
    parser.add_argument("--humidity", type=int, default=74)
    parser.add_argument(
        "--once", type=int, help="Simulate one drink in ml from a full cup"
    )
    parser.add_argument(
        "--auto", type=float, help="Seconds between simulated cup movements"
    )
    parser.add_argument("--demo", action="store_true", help="Random drinks every 30 seconds with periodic refills")
    args = parser.parse_args()
    if args.demo:
        return simulate(args.url.rstrip("/") + "/api")
    if (
        args.once is not None
        and not 0 <= args.once <= 500
        or args.auto is not None
        and args.auto <= 0
    ):
        parser.error("Use a 0–500 ml sip or a positive interval")
    url = args.url.rstrip("/") + "/api/"

    def post(path, **fields):
        requests.post(url + path, json=fields, timeout=2).raise_for_status()

    def reading(level, lifted):
        post(
            "telemetry",
            weight_ml=level,
            lifted=lifted,
            temp_c=args.temp,
            humidity=args.humidity,
        )

    level = 500
    reading(level, False)
    while True:
        after = level
        if args.once is not None:
            after = level - args.once
        elif args.auto:
            time.sleep(args.auto)
            after = level - 120 if level >= 120 else 500
        else:
            input(f"{level} ml on coaster. Enter to lift. ")
        reading(level, True)
        try:
            if args.once is None and not args.auto:
                while True:
                    value = input("New level (0–500 ml), then Enter to put down: ")
                    if value.isdecimal() and int(value) <= 500:
                        after = int(value)
                        break
            time.sleep(1)
        finally:
            reading(after, False)
        amount = classify(level, after)
        if amount:
            post("sip", amount_ml=amount)
        print(
            f"Logged {amount} ml",
            requests.get(url + "status", timeout=2).json(),
            flush=True,
        )
        level = after
        if args.once is not None:
            return


if __name__ == "__main__":
    try:
        main()
    except (EOFError, KeyboardInterrupt):
        pass
    except requests.RequestException as error:
        raise SystemExit(f"Check the Flask server and --url. {error}")
