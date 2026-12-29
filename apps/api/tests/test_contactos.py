"""Contactos del celular: que cada archivo real se lea bien (28-dic-2026)."""

from app.services.contactos import leer, telefono


def test_telefono():
    for crudo, bien in [
        ("300 123 4567", "573001234567"),
        ("+57 300-1234567", "573001234567"),
        ("0057 3001234567", "573001234567"),
        ("573001234567", "573001234567"),
        ("+1 (305) 555-0100", "13055550100"),
        ("123", None),
    ]:
        assert telefono(crudo) == bien, crudo


def test_vcf_iphone_y_android():
    iphone = (
        "BEGIN:VCARD\r\nVERSION:3.0\r\nN:Ruiz;Carolina;;;\r\nFN:Carolina Ruiz los Laguitos\\, Mz\r\n  10\r\n"
        "item1.TEL;type=pref:+57 300 1234567\r\nPHOTO;ENCODING=b:AAAA\r\n BBBB\r\nEND:VCARD\r\n"
    )
    android = (
        "BEGIN:VCARD\nVERSION:2.1\nFN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=46=61=62=69=C3=A1=6E=\n=20=5A\n"
        "TEL;CELL:3109876543\nTEL;HOME:3110000000\nEND:VCARD\nBEGIN:VCARD\nFN:Sin numero\nEND:VCARD\n"
    )
    assert leer((iphone + android).encode()) == {
        "573001234567": "Carolina Ruiz los Laguitos, Mz 10",
        "573109876543": "Fabián Z",
        "573110000000": "Fabián Z",
    }


def test_csv_google():
    c = (
        "First Name,Middle Name,Last Name,Phone 1 - Label,Phone 1 - Value\n"
        "Edwin,,Gran Plus,Mobile,+57 300 1234567 ::: 3109876543\n"
    )
    assert leer(b"\xef\xbb\xbf" + c.encode()) == {
        "573001234567": "Edwin Gran Plus",
        "573109876543": "Edwin Gran Plus",
    }
