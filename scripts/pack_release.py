"""Build the static hosting directory without a bundler."""

from pathlib import Path
import shutil
from tempfile import TemporaryDirectory


ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
RUNTIME_DIRECTORIES = ("css", "src", "assets", "vendor")
IGNORED = shutil.ignore_patterns("__pycache__", "*.pyc", ".DS_Store", "Thumbs.db", "desktop.ini")


def pack():
    if DIST.is_symlink() or (DIST.exists() and (not DIST.is_dir() or DIST.resolve() != DIST)):
        raise ValueError(f"Expected a regular project directory at {DIST}")

    with TemporaryDirectory(prefix=".release-", dir=ROOT) as temporary:
        staging = Path(temporary)
        site = staging / "site"
        previous = staging / "previous"
        site.mkdir()
        shutil.copy2(ROOT / "index.html", site / "index.html")
        for name in RUNTIME_DIRECTORIES:
            shutil.copytree(ROOT / name, site / name, ignore=IGNORED)

        if DIST.exists():
            DIST.rename(previous)
        try:
            site.rename(DIST)
        except OSError:
            if previous.exists() and not DIST.exists():
                previous.rename(DIST)
            raise


def main():
    pack()
    total = 0
    print("dist/")
    for path in sorted(DIST.rglob("*")):
        if path.is_file():
            size = path.stat().st_size
            total += size
            print(f"  {path.relative_to(DIST).as_posix():<36} {size:>7,} B")
    print(f"合计 {total:,} 字节（{total / 1000:.1f} KB）")
    print("将 dist/ 作为 Cloudflare Pages、Netlify Drop、Vercel 或 GitHub Pages 的发布目录。")
    print("部署后使用站点的公开 HTTPS 地址分享。")
    print("在公开地址末尾加 ?cinema=1，即可打开电影巡游。")


if __name__ == "__main__":
    main()
