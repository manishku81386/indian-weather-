
import csv
import io
import json
import zipfile
from pathlib import Path

BASE = Path(__file__).parent
DATA = BASE / "data"
OUTPUT = BASE / "locations.json"

def read_admin_file(filename):
    records = {}

    with open(DATA / filename, encoding="utf-8") as file:
        for row in csv.reader(file, delimiter="\t"):
            if len(row) >= 2:
                records[row[0]] = row[1]

    return records


def prepare_database():

    states_data = read_admin_file("admin1CodesASCII.txt")
    districts_data = read_admin_file("admin2Codes.txt")

    states = []
    for code, name in states_data.items():
        if code.startswith("IN."):
            states.append({
                "code": code,
                "name": name
            })

    districts = []
    for code, name in districts_data.items():
        if code.startswith("IN."):
            parts = code.split(".")
            if len(parts) >= 3:
                districts.append({
                    "code": code,
                    "state_code": ".".join(parts[:2]),
                    "name": name
                })

    places = []

    with zipfile.ZipFile(DATA / "IN.zip") as archive:
        # We need IN.txt, not readme.txt
        txt_file = next(
            (name for name in archive.namelist() if name.endswith("IN.txt")),
            None
        )
        if txt_file is None:
            raise SystemExit("IN.txt was not found inside data/IN.zip.")

        with archive.open(txt_file) as raw_file:
            reader = csv.reader(
                io.TextIOWrapper(raw_file, encoding="utf-8"),
                delimiter="\t"
            )

            for row in reader:

                if len(row) < 15:
                    continue

                # Keep populated places
                if row[6] != "P":
                    continue

                admin1 = row[10]
                admin2 = row[11]

                if not admin1:
                    continue

                state_code = "IN." + admin1

                district_code = ""
                if admin2:
                    district_code = state_code + "." + admin2

                places.append({
                    "id": row[0],
                    "name": row[1],
                    "latitude": float(row[4]),
                    "longitude": float(row[5]),
                    "state_code": state_code,
                    "district_code": district_code
                })

    if not places:
        raise SystemExit(
            "Found 0 places, so locations.json was not changed.\n"
            "Download data/IN.zip from:\n"
            "https://download.geonames.org/export/dump/IN.zip\n"
            "(The IN.zip under export/zip is the postal code file and will not work.)"
        )

    result = {
        "states": states,
        "districts": districts,
        "places": places
    }

    with open(OUTPUT, "w", encoding="utf-8") as file:
        json.dump(result, file, ensure_ascii=False)

    print("Location database created!")
    print("States:", len(states))
    print("Districts:", len(districts))
    print("Places:", len(places))


if __name__ == "__main__":
    prepare_database()
