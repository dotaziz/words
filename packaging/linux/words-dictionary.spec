# Built by COPR through .copr/Makefile. The contents match nfpm.yaml.
%global debug_package %{nil}
%global __strip /bin/true

Name:           words-dictionary
Version:        2.1.0
Release:        1%{?dist}
Summary:        Look up English words from any app with a hotkey
License:        MIT
URL:            https://github.com/dotaziz/words
Source0:        words-%{version}.tar.gz
ExclusiveArch:  x86_64 aarch64

Requires:       webkit2gtk4.1
Requires:       libnotify
Requires:       curl
Requires:       wl-clipboard
Requires:       xclip
Recommends:     libayatana-appindicator-gtk3

%description
Select a word in any app, press Ctrl+Alt+W, and its meaning appears as a
notification. Works online, or offline after an optional download.

%prep
%autosetup -n words-%{version}

%build
# Nothing to compile: bin/ holds the official Neutralinojs programs (MIT).

%install
%ifarch x86_64
install -Dm755 bin/neutralino-linux_x64 %{buildroot}/usr/lib/words/words
%else
install -Dm755 bin/neutralino-linux_arm64 %{buildroot}/usr/lib/words/words
%endif
cp -r resources %{buildroot}/usr/lib/words/
rm -f %{buildroot}/usr/lib/words/resources/js/*.d.ts
install -Dm644 neutralino.config.json %{buildroot}/usr/lib/words/neutralino.config.json
install -Dm755 packaging/linux/words-hotkey %{buildroot}/usr/lib/words/words-hotkey
install -Dm755 packaging/linux/words %{buildroot}%{_bindir}/words
install -Dm755 packaging/linux/words-lookup %{buildroot}%{_bindir}/words-lookup
install -Dm644 packaging/linux/words.desktop %{buildroot}%{_datadir}/applications/words.desktop
install -Dm644 resources/assets/icons/icon.svg %{buildroot}%{_datadir}/icons/hicolor/scalable/apps/words.svg

%files
%license LICENSE
/usr/lib/words
%{_bindir}/words
%{_bindir}/words-lookup
%{_datadir}/applications/words.desktop
%{_datadir}/icons/hicolor/scalable/apps/words.svg

%changelog
* Tue Dec 29 2026 Abdul Aziz Ali <57191126+dotaziz@users.noreply.github.com> - 2.1.0-1
- First COPR build
