"""Local ESP32 stand-in. Positive drops are drinks, rises are refills."""

import argparse
import json
import os
import random
import time
import requests


def classify(before, after):
    return before - after if before - after > 10 else 0


def post(url, payload):
    print(f"{time.strftime('%H:%M:%S')} POST {url} {json.dumps(payload)}", flush=True)
    try:
        response = requests.post(url, json=payload, timeout=2)
        print(f"  HTTP {response.status_code}", flush=True)
    except requests.RequestException as error:
        print(f"  Request failed: {error}", flush=True)


def simulate(base_url):
    api = base_url.rstrip("/") + "/api"
    weight = 500
    temp = 30.5
    humidity = 72
    # Each tick is five seconds. Choose a sip every 4 to 12 ticks.
    ticks_left = random.randint(4, 12)
    amount = random.randint(80, 250)
    next_tick = time.monotonic()

    while True:
        # Refill before lifting the cup. A refill never counts as a sip.
        if ticks_left == 2 and weight < amount:
            weight = 500
        if ticks_left == 0:
            weight -= amount

        temp = round(max(27, min(33, temp + random.uniform(-0.2, 0.2))), 1)
        humidity = max(60, min(85, humidity + random.randint(-1, 1)))
        post(api + "/telemetry", {
            "weight_ml": weight, "temp_c": temp,
            "humidity": humidity, "lifted": ticks_left == 1,
        })
        if ticks_left == 0:
            post(api + "/sip", {"amount_ml": amount})
            ticks_left = random.randint(4, 12)
            amount = random.randint(80, 250)

        ticks_left -= 1
        # Account for time spent waiting for HTTP responses.
        next_tick += 5
        time.sleep(max(0, next_tick - time.monotonic()))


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
    parser.add_argument("base_url", nargs="?", help="Backend URL for the continuous demo")
    parser.add_argument("--interactive", action="store_true", help="Enter cup readings manually")
    args = parser.parse_args()
    if args.base_url:
        args.url = args.base_url
    if args.once is None and args.auto is None and not args.interactive:
        return simulate(args.url)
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
