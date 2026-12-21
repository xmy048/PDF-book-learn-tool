"""Ubuntu build host, Python 3.12+, Node 24. Build in a new private staging tree."""
import argparse, base64, concurrent.futures, hashlib, json, os, shutil, subprocess, tarfile, tempfile, zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VERSION = '0.1.0'
ELECTRON = '45.8.2'
NODE = '24.24.0'
RUNTIMES = {
    'linux': ('fac4e412c83c71d4fe78c098aba46486db84e76e7511bce28dfe914ee2c737a3',
              'e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17'),
    'win32': ('995589212d0daceb6e37e828dcc565765c343aba9bf2b7acbc4f912c8b1be3b3',
              '97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc')
}
LOCK = json.loads((ROOT/'package-lock.json').read_text())['packages']
BACKEND = ['@fastify/multipart','@fastify/static','@pdf-lib/fontkit','archiver','docx',
           'fastify','pdf-lib','sharp','unzipper','zod','pdfjs-dist']

def digest(file, alg='sha256'):
    with file.open('rb') as stream:
        return hashlib.file_digest(stream, alg).hexdigest()

def fetch(url, target, expected, alg='sha256'):
    if target.is_file() and digest(target, alg) == expected:
        return target
    if not url.startswith('https://'):
        raise ValueError('HTTPS required')
    with tempfile.NamedTemporaryFile(dir=target.parent) as part:
        subprocess.run(['curl','--proto','=https','-fsSL','--retry','2','--max-time','900',
                        '-o',part.name,url],check=True)
        if digest(Path(part.name),alg) != expected:
            raise ValueError('Checksum mismatch: '+url)
        shutil.copyfile(part.name,target)
    return target

def dependencies(platform):
    selected = {}
    def visit(parent, name, optional=False):
        key = (parent+'/' if parent else '')+'node_modules/'+name
        if key not in LOCK:
            if parent:
                ancestor = parent.rsplit('/node_modules/',1)[0] if '/node_modules/' in parent else ''
                return visit(ancestor,name,optional)
            if optional:
                return
            raise ValueError('Missing dependency: '+name)
        info = LOCK[key]
        if key in selected or platform not in info.get('os',[platform]) or 'x64' not in info.get('cpu',['x64']) or 'glibc' not in info.get('libc',['glibc']):
            return
        selected[key] = info
        if name=='pdfjs-dist':
            return
        for child in info.get('dependencies',{}):
            visit(key,child)
        for child in info.get('optionalDependencies',{}):
            if name!='sharp' or child=='@img/sharp-'+platform+'-x64':
                visit(key,child,True)
        for child in info.get('peerDependencies',{}):
            if not info.get('peerDependenciesMeta',{}).get(child,{}).get('optional'):
                visit(key,child)
    for name in BACKEND:
        visit('',name)
    return selected

def archive(info):
    alg,encoded = info['integrity'].split('-',1)
    checksum = base64.b64decode(encoded).hex()
    if not info['resolved'].startswith('https://registry.npmjs.org/'):
        raise ValueError('Unexpected dependency origin')
    return fetch(info['resolved'],CACHE/(checksum+'.tgz'),checksum,alg)

def install_libs(target, platform):
    for key,info in dependencies(platform).items():
        with tarfile.open(archive(info)) as tar:
            for item in tar:
                if not item.isfile():
                    continue
                rel=Path(*Path(item.name).parts[1:])
                if not rel.parts or '..' in rel.parts or rel.is_absolute():
                    raise ValueError(item.name)
                if key=='node_modules/pdfjs-dist' and rel.parts[0] not in ('cmaps','standard_fonts','wasm','LICENSE') and str(rel)!='build/pdf.worker.min.mjs':
                    continue
                if any(s.lower() in ('node_modules','tests','test','example','examples','fixtures','.github','docs','benchmark') for s in rel.parts) or rel.suffix in ('.map','.ts','.pdf','.jpg','.png'):
                    continue
                dest=target/key/rel
                dest.parent.mkdir(parents=True,exist_ok=True)
                with tar.extractfile(item) as source,dest.open('wb') as out:
                    shutil.copyfileobj(source,out)

def prefetch():
    packages={info['integrity']:info for platform in PLATFORMS for info in dependencies(platform).values()}
    with concurrent.futures.ThreadPoolExecutor(8) as pool:
        list(pool.map(archive,packages.values()))
    print('Verified packages:',len(packages))


def stage_app(dest,platform,web):
    windows=platform=='win32'
    code=dest/'resources/app'
    code.mkdir(parents=True)
    electron,node=RUNTIMES[platform]
    name=f'electron-v{ELECTRON}-{platform}-x64.zip'
    archive_path=fetch(f'https://github.com/electron/electron/releases/download/v{ELECTRON}/{name}',CACHE/name,electron)
    subprocess.run(['unzip','-q',str(archive_path),'-d',str(dest)],check=True)
    (dest/'resources/default_app.asar').unlink(missing_ok=True)
    (dest/('electron.exe' if windows else 'electron')).rename(dest/('ZhiYe.exe' if windows else 'zhiye-preview'))
    if not windows:
        (dest/'chrome-sandbox').chmod(0o4755)
    runtime=code/'runtime'
    runtime.mkdir()
    base=f'node-v{NODE}-'+('win-x64' if windows else 'linux-x64')
    file=base+('.zip' if windows else '.tar.xz')
    node_file=fetch(f'https://nodejs.org/dist/v{NODE}/{file}',CACHE/file,node)
    if windows:
        with zipfile.ZipFile(node_file) as z:
            for member in ('node.exe','LICENSE'):
                (runtime/member).write_bytes(z.read(base+'/'+member))
    else:
        with tarfile.open(node_file) as tar:
            for member in ('bin/node','LICENSE'):
                with tar.extractfile(base+'/'+member) as src,(runtime/Path(member).name).open('wb') as out:
                    shutil.copyfileobj(src,out)
        (runtime/'node').chmod(0o755)
    (code/'package.json').write_text(json.dumps(dict(name='zhiye-desktop-preview',version=VERSION,main='desktop-main.cjs',type='module')))
    shutil.copyfile(ROOT/'scripts/desktop-main.cjs',code/'desktop-main.cjs')
    shutil.copytree(web,code/'dist/web')
    (code/'assets/fonts').mkdir(parents=True)
    for item in ['UMingCN.ttf','LICENSE-UMing.txt']:
        shutil.copyfile(ROOT/'assets/fonts'/item,code/'assets/fonts'/item)
    subprocess.run(['node','--input-type=module','-e',
        "import sharp from 'sharp';await sharp('desktop/zhiye.svg').resize(256).png().toFile(process.argv[1])",str(code/'icon.png')],cwd=ROOT,check=True)
    subprocess.run(['node_modules/esbuild/bin/esbuild','apps/server/src/main.ts','--bundle','--packages=external',
        '--format=esm','--platform=node','--target=node24','--outfile='+str(code/'server/main.mjs')],cwd=ROOT,check=True)
    shutil.copyfile(ROOT/'apps/server/src/core/verify-database.worker.mjs',code/'server/verify-database.worker.mjs')
    install_libs(code,platform)
    for path in dest.rglob('*'):
        if path.is_symlink() or path.name.lower() in {'project.json','projects.json','notes.json','app-state','backups','staging','.env','.zhiye-lock'} or path.suffix.lower() in {'.pdf','.docx','.db','.log','.zybook','.zyproj','.zynotes'} or '.sqlite' in path.name.lower():
            raise ValueError('Unexpected package entry: '+str(path.relative_to(dest)))
        if path.is_file() and path.suffix in {'.js','.mjs','.cjs','.css','.html','.json','.txt'}:
            content=path.read_bytes()
            if any(x in content for x in [str(Path.home()).encode(),str(ROOT).encode(),b'github_pat_']):
                raise ValueError('Private path or token in '+str(path.relative_to(dest)))

def deb(tree,out):
    control=tree/'DEBIAN'
    control.mkdir()
    (control/'control').write_text(f"""Package: zhiye-desktop-preview
Version: {VERSION}
Architecture: amd64
Maintainer: ZhiYe Project <maintainer@example.invalid>
Section: education
Priority: optional
Depends: libgtk-3-0, libnss3, libxss1, libasound2t64, libgbm1, libxkbcommon0, libcups2t64, libxdamage1, libxrandr2, libxcomposite1, libatk-bridge2.0-0, libdrm2, libxfixes3, libx11-xcb1, libnspr4, libdbus-1-3
Recommends: zenity
Description: ZhiYe desktop preview for PDF reading and local notes
""")
    shortcut=tree/'usr/share/applications/zhiye-preview.desktop'
    shortcut.parent.mkdir(parents=True)
    shortcut.write_text("""[Desktop Entry]
Type=Application
Name=知页桌面预览版
Comment=本地 PDF 阅读和学习笔记
Exec=/opt/zhiye-preview/zhiye-preview
Icon=/opt/zhiye-preview/resources/app/icon.png
Terminal=false
Categories=Education;Office;
StartupNotify=true
""")
    subprocess.run(['dpkg-deb','--root-owner-group','-Zzstd','-z5','--build',tree,out],check=True)

def build(out):
    out.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='zhiye-release-') as stage:
        root=Path(stage)
        web=root/'frontend'
        subprocess.run(['node','--input-type=module','-e',
            "import {build} from 'vite';await build({configFile:'apps/web/vite.config.ts',publicDir:false,envDir:false,build:{outDir:process.argv[1]}})",str(web)],cwd=ROOT,check=True)
        for platform in PLATFORMS:
            tree=root/platform
            dest=tree/'opt/zhiye-preview' if platform=='linux' else tree/'ZhiYe'
            stage_app(dest,platform,web)
            if platform=='linux':
                artifact=root/f'zhiye-desktop-preview_{VERSION}_amd64.deb'
                deb(tree,artifact)
            else:
                artifact=root/f'ZhiYe-Preview-{VERSION}-Windows-x64.zip'
                shutil.make_archive(str(artifact.with_suffix('')),'zip',tree,'ZhiYe')
            sha=digest(artifact)
            shutil.copyfile(artifact,out/artifact.name)
            (out/(artifact.name+'.sha256')).write_text(sha+'  '+artifact.name+'\n')
            print('Built:',out/artifact.name,sha,flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--cache',type=Path,default=Path.home()/'.cache/zhiye-build')
    parser.add_argument('--out',type=Path,default=ROOT/'release')
    parser.add_argument('--platform',choices=['linux','win32','both'],default='both')
    parser.add_argument('--prefetch',action='store_true')
    args=parser.parse_args()
    CACHE=args.cache.resolve()
    CACHE.mkdir(parents=True,exist_ok=True,mode=0o700)
    PLATFORMS=list(RUNTIMES) if args.platform=='both' else [args.platform]
    prefetch()
    if not args.prefetch:
        build(args.out.resolve())

