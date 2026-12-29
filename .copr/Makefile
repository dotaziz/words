# COPR runs "make -f .copr/Makefile srpm outdir=DIR spec=FILE" as root in a clean Fedora.
spec = packaging/linux/words-dictionary.spec
version = $(shell sed -n "s/^Version: *//p" $(spec))

srpm:
	dnf -y install git-core rpm-build
	git config --global --add safe.directory "$(CURDIR)"
	mkdir -p "$(outdir)"
	git archive --prefix=words-$(version)/ -o "$(outdir)/words-$(version).tar.gz" HEAD
	rpmbuild -bs $(spec) --define "_sourcedir $(outdir)" --define "_srcrpmdir $(outdir)"
