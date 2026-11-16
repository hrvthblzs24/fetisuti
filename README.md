# Feti-Süti

A projekt feladatai a [Feti-Süti 2.0 Trello-táblán](https://trello.com/b/8eAcIUWh/feti-s%C3%BCti-20) találhatók.

## Helyi indítás

Node.js 24 vagy újabb szükséges. PowerShellben a projekt mappájából:

```powershell
$env:ADMIN_INITIAL_PASSWORD = Read-Host "Kezdeti admin jelszó"
npm.cmd run dev
```

Webshop: http://127.0.0.1:3000/  
Vezérlőpult: http://127.0.0.1:3000/admin

Az első admin indításkor add meg a kezdeti jelszót. A felhasználónév **hbazsi024**. Az új jelszót a **Jelszóváltás** űrlap menti az adatbázisba. A későbbi indításokhoz elegendő az npm.cmd run dev. A katalógus az első indításkor mintaadatokkal jön létre, a módosítások a helyi SQLite-adatbázisba kerülnek. A kosár és a választott tortakép előnézete a böngészőben működik.

Még hátravan a régi katalógus és termékváltozatok importja, a kedvencek, a rendeléskezelés, a szállítás és SimplePay, a képfájl rendeléshez mentése, valamint az éles admin felület üzembe helyezése.

### MPL és fizetés

A jóváhagyott díjakat az admin Oldalbeállítások fülén add meg egész forintban. A korábbi környezeti változók az első admin mentésig tartalék beállításként működnek:
- COURIER_FEE_HUF — MPL házhozszállítás
- MPL_POST_FEE_HUF — MPL postán maradó
- COD_FEE_HUF — utánvét (0 is megadható)

A konfigurált MPL módok utánvéttel működnek. A postán maradó rendeléshez a vásárló megadja a posta nevét és címét. A címiratkészítés az MPL rendszerében történik. A személyes átvétel a SimplePay bekötéséig nem választható.
### Gmail értesítés

Az admin Értesítések fülén add meg a küldő Gmail-címet és a kétlépcsős azonosítással rendelkező Google-fiók alkalmazásjelszavát. Mentsd a beállításokat, majd használd a Próbaértesítés küldése gombot.

### Publikus Railway-előnézet

Új, üres adatbázissal indítsd a publikus előnézetet. A helyi data/ és node_modules/ mappát ne töltsd fel. Railway-en egy példányt futtass, tartós kötettel a /data útvonalon. Indítóparancs: npm start.

- HOST=0.0.0.0
- DATA_DIR=/data
- PUBLIC_PREVIEW=1
- PUBLIC_ORIGIN a Railway által generált teljes HTTPS-cím
- ADMIN_INITIAL_PASSWORD egy új, erős jelszó
- DFERI_INITIAL_PASSWORD csak akkor szükséges, ha Ferinek külön fiókot hozol létre

A Railway szolgáltatás Public Networking részén a Generate Domain ad HTTPS-címet. A publikus előnézetben a rendelésleadás szünetel.

### Vásárlói profil és admin hozzáférés

Feri profiljához a Railway változók között add meg a jóváhagyott e-mail-címét a DFERI_ADMIN_EMAIL változóban. A saját profilodhoz az OWNER_ADMIN_EMAIL használható. A jóváhagyott címmel létrehozott profilban a meglévő adminjelszóval egyszer kell összekapcsolni a fiókokat. Ezután a Vezérlőpult gomb a bejelentkezett profilból érhető el.
