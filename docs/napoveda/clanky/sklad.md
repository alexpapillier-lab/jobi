---
id: sklad
kategorie: sklad
nazev: Sklad, díly a marže
shrnuti: Produkty a nákupní ceny, rezervace a odpis dílů, minimum a doobjednání, marže a Statistiky (tržby, zisk, DPH, technici).
obrazovky: [inventory, statistics]
pruvodci: [sklad, sklad-objednavky, statistiky]
klicova_slova: [díl, náhradní díl, zásoby, minimum, objednávka, marže, statistiky, tržby, zisk, dph]
overeno: 2026-12-10
---

Ve skladu jsou produkty, jejich počty a nákupní ceny. Produkt jde navázat na model zařízení i na konkrétní opravu, takže se při zadání opravy sám nabídne.


Díl se na zakázce **rezervuje**, ne hned odepisuje. Ze skladu zmizí, až se zakázka dostane do konečného stavu. Do té doby je vidět, že je zamluvený, a nikdo ho nepoužije na jinou opravu.


U produktu se dá nastavit **minimum**. Když počet klesne pod něj, jobi to označí a díl můžete doobjednat u dodavatele přímo z aplikace.


**Statistiky** se otevřou na tomto měsíci. Šipkami vedle období listujete zpět po měsících (týdnech, kvartálech, rocích) a každé číslo ukazuje změnu oproti předchozímu období, nebo oproti stejnému období loni. Nahoře jsou tržby, zisk, marže a přijaté zakázky s křivkou za posledních 12 měsíců, pod nimi karta **Co se změnilo** (která oprava nebo pobočka roste či klesá a kde chybí náklady), rozpracované zakázky podle stavu i s tím, které v něm leží déle než týden, graf po měsících a žebříček oprav a zařízení. Klepnutím na měsíc, opravu nebo zařízení se celé Statistiky zúží jen na ně. Jednotlivé zakázky období jsou na záložce **Zakázky v období** a menu **Export** je stáhne jako CSV pro účetní, nebo celé Statistiky anonymně pro AI.


Peníze se počítají ze zakázek vydaných v období, počty podle přijetí. Když je servis **plátce DPH**, jsou tržby ve výchozím stavu bez DPH a přepínač v liště je ukáže s DPH; zisk a marže jsou vždy bez DPH, protože daň není peníz servisu. Neplátce přepínač nevidí a částky jsou tak, jak jsou na zakázkách.


Ve Statistikách je i karta **Technici**: kdo zakázky přijímá a dokončuje a kolik hodinové práce si kdo zapsal, za vybrané období a pobočku. Bere se z historie zakázek, takže platí, když má každý technik vlastní přihlášení a přezdívku v profilu.


Nákupní ceny se propisují do **marže** ve Statistikách – uvidíte, kolik na které opravě a kterém technikovi skutečně zůstane.
