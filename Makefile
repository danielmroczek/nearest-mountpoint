.PHONY: install dry-run

install:
	node ./src/getMountsFromNetworks.js

dry-run:
	node ./src/getMountsFromNetworks.js --dry-run
