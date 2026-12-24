"""Vytvoří web/sablony/evidence-servisnich-zakazek.xlsx (šablona ke stažení na /jobi-vs-excel).

Spuštění: python3 -m pip install openpyxl && python3 scripts/sablony/evidence_zakazek.py
První list „Zakázky“ má sloupce Jméno, Telefon a E-mail pojmenované tak, aby je
jobi poznalo při Zákazníci → Import ze souboru (src/lib/csv.ts, VZORY).
"""
from pathlib import Path
from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.formatting.rule import FormulaRule
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.utils import get_column_letter
from datetime import date

CIL = Path(__file__).resolve().parents[2] / "web" / "sablony" / "evidence-servisnich-zakazek.xlsx"
RADKU = 500
MODRA, TEXT, LINKA, POVRCH = "2EC8FF", "111412", "DADED9", "F3F5F2"

SLOUPCE = [  # název, šířka, formát
    ("Číslo zakázky", 14, "@"),
    ("Datum příjmu", 13, "d. m. yyyy"),
    ("Jméno", 22, "@"),
    ("Telefon", 15, "@"),
    ("E-mail", 24, "@"),
    ("Zařízení", 24, "@"),
    ("IMEI / sériové číslo", 20, "@"),
    ("Popis závady", 34, "@"),
    ("Stav", 22, "@"),
    ("Odhad ceny (Kč)", 14, '#,##0 "Kč"'),
    ("Cena schválena", 13, "@"),
    ("Technik", 14, "@"),
    ("Použité díly", 26, "@"),
    ("Cena celkem (Kč)", 15, '#,##0 "Kč"'),
    ("Datum vydání", 13, "d. m. yyyy"),
    ("Záruka (měsíce)", 13, "0"),
    ("Záruka do", 13, "d. m. yyyy"),
    ("Další informace", 30, "@"),
]
STAVY = ["Přijato", "Diagnostika", "Čeká na schválení ceny", "Čeká na díl", "V opravě",
         "Hotovo – k vyzvednutí", "Vydáno", "Reklamace", "Zrušeno"]
BARVY = {"Hotovo – k vyzvednutí": "D9F7E6", "Vydáno": "ECEFEC", "Čeká na schválení ceny": "FFF1D6",
         "Čeká na díl": "FFF1D6", "Reklamace": "FDE2E2", "Zrušeno": "ECEFEC"}
col = {n: get_column_letter(i + 1) for i, (n, _, _) in enumerate(SLOUPCE)}
tenka = Side(style="thin", color=LINKA)


def hlavicka(ws):
    for i, (nazev, sirka, _) in enumerate(SLOUPCE, 1):
        c = ws.cell(row=1, column=i, value=nazev)
        c.font = Font(bold=True, color=TEXT)
        c.fill = PatternFill("solid", fgColor=MODRA)
        c.alignment = Alignment(vertical="center", wrap_text=True)
        c.border = Border(bottom=tenka)
        ws.column_dimensions[get_column_letter(i)].width = sirka
    ws.row_dimensions[1].height = 32
    ws.freeze_panes = "C2"


def radky(ws, od, do):
    for r in range(od, do + 1):
        for i, (nazev, _, fmt) in enumerate(SLOUPCE, 1):
            c = ws.cell(row=r, column=i)
            c.number_format = fmt
            c.alignment = Alignment(vertical="top", wrap_text=nazev in ("Popis závady", "Použité díly", "Další informace"))
            c.border = Border(bottom=tenka)
        v, m = col["Datum vydání"], col["Záruka (měsíce)"]
        ws[f'{col["Záruka do"]}{r}'] = f'=IF(OR({v}{r}="",{m}{r}=""),"",EDATE({v}{r},{m}{r}))'
    dv = DataValidation(type="list", formula1="=Seznamy!$A$2:$A$%d" % (len(STAVY) + 1), allow_blank=True)
    dv.error, dv.errorTitle = "Vyberte stav ze seznamu (seznam upravíte na listu Seznamy).", "Neznámý stav"
    ws.add_data_validation(dv)
    dv.add(f'{col["Stav"]}{od}:{col["Stav"]}{do}')
    an = DataValidation(type="list", formula1='"Ano,Ne"', allow_blank=True)
    ws.add_data_validation(an)
    an.add(f'{col["Cena schválena"]}{od}:{col["Cena schválena"]}{do}')
    rozsah = f"A{od}:{get_column_letter(len(SLOUPCE))}{do}"
    s = col["Stav"]
    for stav, barva in BARVY.items():
        ws.conditional_formatting.add(rozsah, FormulaRule(formula=[f'${s}{od}="{stav}"'], fill=PatternFill("solid", fgColor=barva)))
    ws.auto_filter.ref = f"A1:{get_column_letter(len(SLOUPCE))}{do}"


wb = Workbook()
zak = wb.active
zak.title = "Zakázky"
hlavicka(zak)
radky(zak, 2, RADKU + 1)

uk = wb.create_sheet("Ukázka")
hlavicka(uk)
radky(uk, 2, 5)
UKAZKA = [
    ["Z-0001", date(2026, 12, 1), "Jan Novák", "000 000 001", "jan.novak@example.com", "Apple iPhone 13", "350000000000001",
     "Prasklé sklo displeje", "Vydáno", 3490, "Ano", "Petr", "Displej iPhone 13", 3490, date(2026, 12, 2), 6, None, "Zákazník chce zpět staré sklo"],
    ["Z-0002", date(2026, 12, 3), "Eva Dvořáková", "000 000 002", "", "Silniční kolo Trek Madone", "",
     "Přeskakuje řetěz, seřídit řazení", "V opravě", 650, "Ano", "Tomáš", "", None, None, None, None, ""],
    ["Z-0003", date(2026, 12, 4), "Petr Svoboda", "000 000 003", "petr.svoboda@example.com", "Pračka Bosch Serie 4", "SN 4242-17",
     "Nevypouští vodu, diagnostika", "Čeká na schválení ceny", 490, "Ne", "Petr", "", None, None, None, None, "Volat po 16. hodině"],
]
for r, hodnoty in enumerate(UKAZKA, 2):
    for i, h in enumerate(hodnoty, 1):
        if SLOUPCE[i - 1][0] == "Záruka do":
            continue
        uk.cell(row=r, column=i, value=h)

sez = wb.create_sheet("Seznamy")
sez["A1"] = "Stavy zakázek (upravte podle sebe)"
sez["A1"].font = Font(bold=True)
for i, s in enumerate(STAVY, 2):
    sez[f"A{i}"] = s
sez.column_dimensions["A"].width = 34

pre = wb.create_sheet("Přehled")
pre["A1"] = "Přehled zakázek podle stavu"
pre["A1"].font = Font(bold=True, size=14)
pre["A3"], pre["B3"], pre["C3"] = "Stav", "Počet", "Cena celkem (Kč)"
for c in ("A3", "B3", "C3"):
    pre[c].font = Font(bold=True)
    pre[c].fill = PatternFill("solid", fgColor=POVRCH)
s, cc = col["Stav"], col["Cena celkem (Kč)"]
for i, _ in enumerate(STAVY, 4):
    pre[f"A{i}"] = f"=Seznamy!A{i - 2}"
    pre[f"B{i}"] = f"=COUNTIF(Zakázky!${s}:${s},A{i})"
    pre[f"C{i}"] = f"=SUMIF(Zakázky!${s}:${s},A{i},Zakázky!${cc}:${cc})"
    pre[f"C{i}"].number_format = '#,##0 "Kč"'
k = 4 + len(STAVY)
pre[f"A{k}"] = "Celkem"
pre[f"A{k}"].font = Font(bold=True)
pre[f"B{k}"] = f"=SUM(B4:B{k - 1})"
pre[f"C{k}"] = f"=SUM(C4:C{k - 1})"
pre[f"C{k}"].number_format = '#,##0 "Kč"'
pre.column_dimensions["A"].width = 30
pre.column_dimensions["B"].width = 10
pre.column_dimensions["C"].width = 18

nav = wb.create_sheet("Jak šablonu používat")
TEXTY = [
    ("Šablona evidence servisních zakázek", True),
    ("Zdarma od jobi (appjobi.com). Můžete ji libovolně upravovat a používat.", False),
    ("", False),
    ("1. Každá zakázka má vlastní řádek na listu Zakázky. Číslo zakázky pište v jedné řadě (Z-0001, Z-0002…).", False),
    ("2. Stav vybírejte ze seznamu. Seznam stavů upravíte na listu Seznamy, barvy řádků se řídí stavem.", False),
    ("3. Telefon pište s mezerami po trojicích číslic, aby ho Excel nezkrátil na tvar 6,03E+08.", False),
    ("4. Záruka do se dopočítá sama z data vydání a počtu měsíců záruky.", False),
    ("5. List Přehled ukazuje počet zakázek a tržbu podle stavu.", False),
    ("6. List Ukázka obsahuje tři smyšlené zakázky. Před používáním ho klidně smažte.", False),
    ("", False),
    ("Až vám tabulka přestane stačit", True),
    ("Zákazníky z listu Zakázky nahrajete do jobi v Zákazníci → Import ze souboru: sloupce Jméno, Telefon a E-mail se poznají samy a zákazník se stejným telefonem se nezaloží dvakrát.", False),
    ("Jobi navíc ukáže zákazníkovi stav opravy online, cenu schválí z telefonu a fakturu vystavíte přímo ze zakázky. Prvních 30 dní je zdarma: https://appjobi.com", False),
]
for i, (t, tucne) in enumerate(TEXTY, 1):
    c = nav.cell(row=i, column=1, value=t)
    c.font = Font(bold=tucne, size=14 if tucne and i == 1 else 11)
    c.alignment = Alignment(wrap_text=True, vertical="top")
nav.column_dimensions["A"].width = 110

wb.properties.title = "Šablona evidence servisních zakázek"
wb.properties.creator = "jobi (appjobi.com)"
CIL.parent.mkdir(parents=True, exist_ok=True)
wb.save(CIL)
print(CIL, CIL.stat().st_size)
