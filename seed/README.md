# Localhost Test Seeder (`seed/seed.py`)

Run this script whenever you want to populate or reset your local POS backend store (`.data/pos-store.json`) for testing on `http://localhost:3000` without waiting for an Owner Google sync.

## Commands

```bash
# Seed test data (safe merge if store already exists)
python3 seed/seed.py

# Wipe local store and re-seed fresh
python3 seed/seed.py --reset

# Seed with a custom staff test password
python3 seed/seed.py --reset --password mytestpass

# Inspect current local store counts & staff accounts
python3 seed/seed.py --summary
```

You can also run `npm run seed`.

## Default Localhost Staff Test Accounts

Default password: `password123`

- **Shop Attendant (Karatina Main)**: `attendant1`
- **Shop Attendant (Nyeri Express)**: `attendant2`
- **Repair Technician (Karatina Main)**: `tech1`
- **Repair Technician (Nyeri Express)**: `tech2`
