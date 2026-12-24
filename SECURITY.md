# Security

Please report vulnerabilities privately: open the repository's **Security** tab
on GitHub and choose **Report a vulnerability**. Do not open a public issue.

Useful things to include: the Seesby version, your system, and the smallest
config or server that shows the problem. Remove real secrets first.

Problems we especially want to hear about:

- a secret that shows up in the output or in `~/.seesby/state.json`
- a server that gets out of the `--live` sandbox, or reads your home folder
- a config or server reply that makes Seesby run something it should not

Only the latest version gets fixes.
