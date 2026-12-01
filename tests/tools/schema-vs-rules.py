# Cross-checks every field of the app's stored data types (src/data/types.ts) against the field
# lists the Firestore rules accept. Usage: python schema-vs-rules.py <types.ts> <rules file>
import re, sys
types_src = open(sys.argv[1], encoding='utf-8').read()
rules = open(sys.argv[2], encoding='utf-8').read().replace('\r\n', '\n')

def iface(name):
    m = re.search(r'export interface ' + name + r' \{(.*?)\n\}', types_src, re.S)
    body = re.sub(r'/\*.*?\*/', '', m.group(1), flags=re.S)
    fields = {}
    for line in body.split('\n'):
        line = re.sub(r'//.*', '', line).strip()
        fm = re.match(r'([A-Za-z0-9_]+)(\??):', line)
        if fm:
            fields[fm.group(1)] = fm.group(2) != '?'
    return fields

def rule_lists(fn):
    m = re.search(r'function ' + fn + r'\((.*?)\n    \}', rules, re.S)
    body = m.group(0)
    lists = re.findall(r'\[([^\[\]]*)\]', body)
    names = []
    for l in lists:
        names.append([x.strip().strip("'") for x in l.split(',') if x.strip().startswith("'")])
    return body, names

checks = [
    ('Task', 'isTask'), ('CalendarEvent', 'isEvent'), ('Reminder', 'isReminder'), ('SavingsGoal', 'isSavingsGoal'),
    ('Bill', 'isBill'), ('Expense', 'isExpense'), ('WishItem', 'isWishItem'), ('Goal', 'isGoal'), ('Note', 'isNote'),
]
problems = 0
for t, fn in checks:
    fields = iface(t)
    body, lists = rule_lists(fn)
    allowed, required = set(lists[0]) | {'id'}, set(lists[1]) | {'id'}
    missing = [f for f in fields if f not in allowed]
    req_not_required_in_type = [f for f in required if f in fields and not fields[f]]
    req_unknown = [f for f in required if f not in fields]
    status = 'OK' if not (missing or req_not_required_in_type or req_unknown) else 'MISMATCH'
    if status != 'OK': problems += 1
    print(f'{t:13} {status}  type fields={len(fields)}  not allowed by rules={missing}  rules require but type optional={req_not_required_in_type} unknown required={req_unknown}')

for t, fn, extra_opt in [('Settings', 'isSettings', ['budgetAlerts', 'monthlyBudgets']), ('AlarmSettings', 'isAlarmSettings', []),
                         ('ReminderConfig', 'isReminderConfig', ['alarmEnabled', 'alarmLeadMinutes']), ('OnboardingProfile', 'isOnboarding', [])]:
    fields = iface(t)
    body, lists = rule_lists(fn)
    keys = set(lists[0]) | set(extra_opt)
    required = set(lists[0])
    missing = [f for f in fields if f not in keys]
    opt_but_required = [f for f in required if f in fields and not fields[f]]
    unknown = [f for f in required if f not in fields]
    status = 'OK' if not (missing or opt_but_required or unknown) else 'MISMATCH'
    if status != 'OK': problems += 1
    print(f'{t:17} {status}  fields={len(fields)}  not allowed={missing}  required-but-optional-in-type={opt_but_required}  required-but-not-in-type={unknown}')
print('PROBLEMS:', problems)
