#!/bin/sh
# Git does not version .git/hooks, so a fresh clone has no gate until this runs.
git config core.hooksPath scripts/hooks && echo "pre-push gate installed"
