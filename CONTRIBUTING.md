# Contributing

Thank you for looking at SvanBot V15. It is one bot, written in Blood, with no third-party code.

## Before you start

- Read the [README](README.md).
- Keep to Blood and its standard library and packages. Do not add third-party code.
- Keep keys, hand logs and hole cards out of the repository, the logs and any message.

## Making a change

1. Run `tools/setup.sh` once, then `blood check && blood test --release --guard`.
2. Make one change per pull request, with tests in the matching `*_tests.blood` file.
3. Show the effect with the simulator: `svan.sim.compare` on identical deals, and `svan.sim.rivals`.
   A change that does not clear its interval is not kept (see the README).
4. Say in the pull request what was measured, with the command and the numbers.

## Checks

CI runs `blood check` and `blood test --release --guard` on every push and pull request. A pull request
should pass them before review.
