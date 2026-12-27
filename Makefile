# Path Logic - Development Makefile

.DEFAULT_GOAL := help

.PHONY: help list-targets completion check-ports install-hooks \
	install \
	dev storybook \
	build build-staging build-storybook \
	test test-storybook e2e \
	format format-check typecheck lint \
	deploy \
	clean

##@ General

help: ## Show this grouped list of targets
	@awk 'BEGIN {FS = ":.*## *"; printf "\n\033[1mPath Logic\033[0m — Available Targets\n"} \
		/^[a-zA-Z0-9_.-]+:.*##/ { printf "  \033[36m%-20s\033[0m %s\n", $$1, $$2 } \
		/^##@/ { printf "\n\033[1m%s\033[0m\n", substr($$0, 5) }' $(MAKEFILE_LIST)
	@echo ""

list-targets: ## Print all target names (for shell completion)
	@awk -F: '/^[a-zA-Z0-9_.-]+:.*##/ { print $$1 }' $(MAKEFILE_LIST)

completion: ## Output bash target completion script (eval "$(make -s completion)")
	@printf '%s\n' \
		'_make_target_completion() {' \
		'  local cur dir="." file="" i' \
		'  cur="$${COMP_WORDS[COMP_CWORD]}"' \
		'  for ((i=1; i<COMP_CWORD; i++)); do' \
		'    case "$${COMP_WORDS[i]}" in' \
		'      -C|--directory) dir="$${COMP_WORDS[i+1]}"; ((i++)) ;;' \
		'      -f|--file|--makefile) file="$${COMP_WORDS[i+1]}"; ((i++)) ;;' \
		'    esac' \
		'  done' \
		'  if [[ -z "$$file" ]]; then' \
		'    for cand in GNUmakefile makefile Makefile; do' \
		'      if [[ -f "$$dir/$$cand" ]]; then file="$$dir/$$cand"; break; fi' \
		'    done' \
		'  elif [[ "$$file" != /* ]]; then' \
		'    file="$$dir/$$file"' \
		'  fi' \
		'  [[ -f "$$file" ]] || return 0' \
		'  local targets' \
		'  targets=$$(awk -F: '\''/^[a-zA-Z0-9_.-]+:([^=]|$$)/ && $$1 !~ /^\./ { print $$1 }'\'' "$$file")' \
		'  COMPREPLY=( $$(compgen -W "$$targets" -- "$$cur") )' \
		'}' \
		'complete -F _make_target_completion make'

##@ Setup

install: ## Install dependencies
	npm ci --force

install-hooks: ## Configure native Git hooks (.githooks/pre-commit)
	git config core.hooksPath .githooks && chmod +x .githooks/pre-commit

check-ports: ## Verify ports.json has no collisions or range violations
	node scripts/verify-ports.mjs

##@ Development

dev: ## Start development server
	npm run dev

storybook: ## Start Storybook dev server
	npm run storybook

##@ Build

build: ## Build for production
	npm run build

build-staging: ## Build for staging
	npm run build-staging

build-storybook: ## Build static Storybook
	npm run build-storybook

##@ Testing

test: ## Run all tests
	npm run test
	@echo "✅ All tests passed"

test-storybook: ## Run Storybook test runner
	npm run test-storybook

e2e: ## Run Playwright E2E tests
	npm run e2e

##@ Quality

format: ## Format all files with Prettier
	npm run format

format-check: ## Check formatting (CI)
	npm run format-check

typecheck: ## Run TypeScript type checking
	npm run typecheck

lint: ## Run all linters
	npm run lint
	@echo "✅ All linting checks passed"

##@ Deployment

deploy: ## Deploy to Firebase Hosting
	npx firebase deploy --only hosting

##@ Cleanup

clean: ## Remove build artifacts
	rm -rf .next out dist node_modules/.cache
	@echo "✅ Cleaned build artifacts"
