#!/bin/sh
# Yayın: surum/surum.go içindeki sürümü artır, sonra:  ./yayinla.sh "Değişiklik 1" "Değişiklik 2"
# Ardından main dalına commit + push. Kurulu merkezler en geç 30 dakikada, ajanlar hemen ardından güncellenir.
set -e
cd "$(dirname "$0")"
[ $# -gt 0 ] || { echo "En az bir değişiklik maddesi yazın"; exit 1; }
./derle.sh >/dev/null
V=$(sed -n 's/^const V = "\(.*\)"/\1/p' surum/surum.go)
Y=${YAYIN:-yayin}
mkdir -p "$Y"; rm -f "$Y"/*.zip
python3 - "$V" "$Y" "$@" <<'P'
import sys,json,hashlib,zipfile,datetime
v,y,*notes=sys.argv[1:]
b=open('cikti/UzakEkran-Merkez.exe','rb').read(); f=f'UzakEkran-Merkez-{v}.zip'
with zipfile.ZipFile(f'{y}/{f}','w',zipfile.ZIP_DEFLATED,compresslevel=9) as z: z.writestr('UzakEkran-Merkez.exe',b)
import shutil
shutil.copy('cikti/UzakEkran-Merkez.exe', f'{y}/UzakEkran-Merkez-son.exe')
open(f'{y}/UzakEkran-Merkez-son.exe.sha256','w').write(hashlib.sha256(b).hexdigest())
json.dump({'version':v,'date':str(datetime.date.today()),'file':f,'sha256':hashlib.sha256(b).hexdigest(),'notes':notes},open(f'{y}/surum.json','w'),ensure_ascii=False,indent=1)
print(v,f,len(b))
P
