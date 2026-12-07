GO ?= go
NODE_HOME := $(CURDIR)/.local/node
NODE_BIN := $(CURDIR)/.local/bin/classroomd
GO_SOURCES := $(shell find chain -name '*.go') chain/go.mod chain/go.sum

.PHONY: build init start web

build: $(NODE_BIN)

$(NODE_BIN): $(GO_SOURCES)
	cd chain && $(GO) build -o "$(NODE_BIN)" ./cmd/classroomd

init: build
	bash scripts/init-chain.sh "$(NODE_BIN)" "$(NODE_HOME)"

start: build
	@test -f "$(NODE_HOME)/initialized" || { echo '请先运行 make init。'; exit 1; }
	"$(NODE_BIN)" start --home "$(NODE_HOME)"

web:
	npm run dev
