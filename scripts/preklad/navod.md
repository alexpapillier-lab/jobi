# Překlad Jobi do angličtiny přes ChatGPT

Je tu {{TEXTU}} textů v {{POCET}} souborech. Soubory jdou podle důležitosti: nejdřív to, co servis vidí každý den. Nemusíte je dělat všechny najednou, aplikace funguje i s částí překladu (zbytek zůstane česky).

## Jak na to

1. Otevřete v ChatGPT nový chat a vložte do něj celý text ze souboru `ZADANI-PRO-CHATGPT.txt`.
2. Přiložte první soubor ze složky `1-k-prekladu`.
3. Odpověď zkopírujte a uložte do složky `2-hotove`, třeba jako `001.json`. Na názvu nezáleží.
   Když ChatGPT skončí v půlce, napište „continue“ a obě části uložte do dvou souborů.
4. Přiložte další soubor. Po pěti až deseti souborech začněte nový chat a zadání vložte znovu, jinak začne ChatGPT pravidla zapomínat.
5. Až budete mít kus hotový, napište mi. Překlady načtu a zkontroluji: že nic nechybí, že zůstaly proměnné jako `{n}` a že se text vejde na tlačítko. Co neprojde, vrátím.

První soubor doporučuji poslat samotný a dát mi ho zkontrolovat, než uděláte ostatní.

## Dobré vědět

- V souborech jsou jen texty z programu, žádné údaje zákazníků.
- Texty u EET, daní a podmínek berte od ChatGPT jen jako pracovní verzi. Než je uvidí zákazník v zahraničí, musí je projít člověk, který tomu rozumí.
- Když se v aplikaci mezitím změní česká věta, její starý překlad se prostě nepoužije a objeví se v příštím exportu.

## Seznam souborů

| Soubor | Část aplikace | Textů | Znaků |
|---|---|---|---|
{{SEZNAM}}
