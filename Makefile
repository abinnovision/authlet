# Each target below runs tools/<target>.sh. Ordering and flags live in the scripts, so
# this file holds no logic; README.md documents what each one does.
.PHONY: install install-immutable check-deps setup-env setup-docker setup-dev \
	setup-worktree teardown-worktree ports

# These targets share .env and the compose stack, so `make -j` must not overlap them.
.NOTPARALLEL:

install:
	yarn install

# CI installation with lockfile validation
install-immutable:
	yarn install --immutable

check-deps setup-env setup-docker setup-dev setup-worktree teardown-worktree ports:
	@./tools/$@.sh
