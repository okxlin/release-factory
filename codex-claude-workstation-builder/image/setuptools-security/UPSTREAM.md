# Ubuntu setuptools source backports

These fixes target the complete Ubuntu 24.04 `python3-setuptools` and
`python3-setuptools-whl` 68.1.2-2ubuntu1.3 instances, before pipx environments
can seed from the distro wheel. The distro version and all unrelated package
files remain unchanged. Source hashes and wheel RECORD entries are verified
before mutation; unknown source shapes stop the build.

- [CVE-2025-47273](https://ubuntu.com/security/CVE-2025-47273) is already fixed
  by Ubuntu in this version. Its `PackageIndex` containment source is preserved
  and checked against SHA-256
  `b5324e4c217dc49d3fa22d13b552a2106394003bd4b08ba6c815e1de4ff341d1`.
- [CVE-2026-59890](https://ubuntu.com/security/CVE-2026-59890) is already fixed
  by Ubuntu 68.1.2-2ubuntu1.3 through the official backport of
  [dd9f436a](https://github.com/pypa/setuptools/commit/dd9f436a36486b4cb8a4c70a2321548b0be09b8f).
  This normalizes both the manifest pattern and candidate path to NFC in
  `setuptools.command.egg_info.FileList`. Real PEP 517 sdist tests verify that
  NFD filenames excluded by NFC rules do not leak into the archive. This
  upstream fix does not change the independent legacy distutils FileList API.
  Both owning files are preserved and checked against their official package
  SHA-256 identities: `egg_info.py`
  `e3c7a7ec71f2452fa6fbc2cc7fea685cb2f8cb4173b79ffc482011c9a6edb36e`
  and `unicode_utils.py`
  `415cabc89254ad01a034af2a1dd57f2bccf62f18d19bb94f6a2ddbe5421a2218`.
- [GHSA-xmj3-9gf7-h52w](https://github.com/advisories/GHSA-xmj3-9gf7-h52w):
  backport [6d07b8d](https://github.com/pypa/setuptools/commit/6d07b8d17890dda58d944ac51e58f54af92d52af).
  Validate dotted namespace identifiers and real-path containment before the
  legacy Wheel installer writes namespace files. POSIX absolute and symlink
  escapes are rejected; legitimate dotted namespace installation is preserved.

The 2026-12-21 refresh verifies the three all-architecture packages from the
[official Ubuntu security archive](https://security.ubuntu.com/ubuntu/):

- `python3-setuptools_68.1.2-2ubuntu1.3_all.deb`, SHA-256
  `f82baf6c6cb7b7fd937a5e3c0d7fcaed0cb00b631b949780e477103127ce588b`.
- `python3-setuptools-whl_68.1.2-2ubuntu1.3_all.deb`, SHA-256
  `c4b2912515968660c23a77de762926e28d603cd3bbf3ed5e430eda2b26c58719`.
- `python3-pkg-resources_68.1.2-2ubuntu1.3_all.deb`, SHA-256
  `4ba804bcdabfae11d4dc2cf73facd079c524bf6ef70df125af500f735368e155`.

The official Debian source archive's changelog records the Unicode fix on
2026-12-15. Its SHA-256 is
`36b74ec9af5237a98f6881fe451e3edc93f44bad58793f85d8513151592b0de0`.
System and wheel sources agree byte-for-byte. The package version check remains
exact and unknown source shapes still stop before mutation.

The build verifies both the system tree and the patched, RECORD-validated
wheel with ten offline consumer tests each. `wheel.py` and RECORD are the only
uncompressed wheel entries changed; upstream license files
remain intact (setuptools: MIT). Existing raw scanner findings remain visible.
This backport is separate from pip's stripped vendored `pkg_resources` subset
and makes no claim about independently downloaded packages or all legacy APIs.
