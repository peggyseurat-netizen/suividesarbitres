#!/usr/bin/env python3
"""Convertit une fiche Excel FFF « suivi charge et entraînements » en fichier JSON importable dans l'application Charge Arbitre.
Usage : python3 excel_vers_app.py fiche.xlsx [sortie.json]
"""
import sys, json, random, string, datetime as dt
import openpyxl
from openpyxl.utils import column_index_from_string as ci

COLORS = {  # couleur de fond Excel -> thème de l'application
    'FFFF0000': 'match', 'FFFFC000': 'pma', 'FF00B0F0': 'vitesse', 'FF7030A0': 'force', 'FFA10CC4': 'explo',
    'FFFFFF00': 'vivacite', 'FFFF99FF': 'aerobie', 'FFFF7C80': 'prevention', 'FFFF5757': 'prevention', 'FF92D050': 'recup',
}
DAY_COLS = ['E', 'H', 'K', 'N', 'Q', 'T', 'W']
SLOT_OFF = [0, 2, 4, 6]
uid = lambda: ''.join(random.choices(string.ascii_lowercase + string.digits, k=7))

def num(v):
    try:
        return None if v in (None, '') else float(v)
    except Exception:
        return None

def text(v):
    return '' if v is None or str(v).startswith('=') else str(v).strip()

def convert(path):
    wb = openpyxl.load_workbook(path, data_only=False)
    som, sui = wb['SOMMAIRE'], wb['SUIVI']
    st = {'version': 1, 'example': False,
          'profile': {'nom': text(som['C5'].value) if text(som['C5'].value) != 'noter' else '',
                      'prenom': text(som['C7'].value) if text(som['C7'].value) != 'noter' else '',
                      'categorie': text(som['C9'].value) or 'FFE2', 'saison': text(som['C11'].value), 'objectifs': text(som['D26'].value)},
          'season': {'start': '2026-06-01', 'weeks': 56},
          'params': {'vmax': num(som['O42'].value) or 26, 'kmMatch': num(som['P42'].value) or 9, 'miMatch': num(som['Q42'].value) or 1000, 'hiMatch': num(som['R42'].value) or 400},
          'vmaRef': num(som['J13'].value) or 15, 'vmaTests': [], 'fieldTests': [],
          'fc': {'repos': num(som['J17'].value) or 50, 'max': num(som['K17'].value) or 179, 'pct': num(som['L17'].value) or 90},
          'distCalc': {'vma': num(som['O17'].value) or 17, 'pct': num(som['P17'].value) or 100, 'dur': num(som['Q17'].value) or 10},
          'weeks': {}}
    # tests VMA (M5:R6) — dates au format jj/mm
    for col in 'MNOPQR':
        d, v = som[f'{col}5'].value, num(som[f'{col}6'].value)
        if v is not None:
            date = ''
            if isinstance(d, (dt.date, dt.datetime)):
                date = d.strftime('%Y-%m-%d')
            elif d and '/' in str(d):
                j, m = str(d).split('/')[:2]
                date = f"2026-{int(m):02d}-{int(j):02d}"
            st['vmaTests'].append({'date': date, 'vma': v})
    # tests à blanc (colonnes C..I, lignes 33-37)
    for col in 'CDEFGHI':
        d = som[f'{col}33'].value
        vals = [num(som[f'{col}{r}'].value) for r in (34, 35, 36)]
        sds = text(som[f'{col}37'].value)
        if any(v is not None for v in vals) or sds:
            date = ''
            if d and '/' in str(d):
                j, m = str(d).split('/')[:2]; date = f"2026-{int(m):02d}-{int(j):02d}"
            st['fieldTests'].append({'date': date, 'v1': vals[0], 'v2': vals[1], 'v3': vals[2], 'sds': sds})
    # semaines : bloc de 8 lignes à partir de la ligne 13, lundi 1/6/2026
    monday = dt.date(2026, 6, 1)
    unknown = set()
    for k in range(56):
        r0 = 13 + 8 * k
        key = (monday + dt.timedelta(days=7 * k)).isoformat()
        w = {'sessions': [], 'injuryDays': num(sui[f'AP{r0}'].value) or 0, 'remarks': text(sui[f'AQ{r0}'].value),
             'reath': text(sui[f'AU{r0}'].value), 'menstru': text(sui[f'AV{r0}'].value), 'cognitif': text(sui[f'AW{r0}'].value),
             'facteurs': text(sui[f'AX{r0}'].value), 'cycle': text(sui[f'AY{r0}'].value),
             'km': num(sui[f'AZ{r0}'].value), 'mi': num(sui[f'BB{r0}'].value), 'hi': num(sui[f'BD{r0}'].value), 'vmax': num(sui[f'BF{r0}'].value),
             'zone5': None, 'eval': {'suivi': text(sui[f'BI{r0}'].value), 'nb': text(sui[f'BK{r0}'].value), 'spec': text(sui[f'BM{r0}'].value), 'coh': text(sui[f'BO{r0}'].value)}}
        z = sui[f'BG{r0}'].value
        if isinstance(z, dt.time):
            secs = z.hour * 3600 + z.minute * 60 + z.second
            w['zone5'] = secs if secs > 0 else None
        for d, col in enumerate(DAY_COLS):
            for sl, off in enumerate(SLOT_OFF):
                c = sui[f'{col}{r0 + off}']
                v = num(c.value)
                if v is None or v <= 0:
                    continue
                rgb = c.fill.fgColor.rgb if c.fill and c.fill.fill_type == 'solid' and c.fill.fgColor.type == 'rgb' else None
                theme = COLORS.get(rgb)
                if theme is None:
                    unknown.add(str(rgb)); theme = 'pma'
                w['sessions'].append({'id': uid(), 'day': d, 'slot': sl, 'theme': theme, 'theme2': None, 'dur': None, 'rpe': None,
                                      'load': round(v), 'manual': True, 'note': '' if rgb in COLORS else 'thème à vérifier (couleur Excel non reconnue)'})
        if w['sessions'] or w['km'] is not None or w['remarks'] or w['zone5']:
            st['weeks'][key] = w
    if unknown:
        print('Couleurs non reconnues (thème mis à PMA, à vérifier) :', ', '.join(unknown), file=sys.stderr)
    return st

if __name__ == '__main__':
    src = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else src.rsplit('.', 1)[0] + '.json'
    st = convert(src)
    json.dump(st, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(f"{out} : {len(st['weeks'])} semaines, {sum(len(w['sessions']) for w in st['weeks'].values())} séances")
