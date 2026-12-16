# Run the app locally like the test server

One podman container, `tp-local`, set up like `share_web`: Ubuntu 26.04 with systemd, nginx on port 80,
the backend as the `task-protocoller` service, and MariaDB. The app is built in production mode.

You need podman and Node on your computer. The first start takes several minutes.

```bash
deploy/local/local-prod.sh up         # create it the first time, start it later
deploy/local/local-prod.sh deploy     # after a code change: rebuild and put it in, data kept
deploy/local/local-prod.sh logs       # backend log
deploy/local/local-prod.sh shell      # root shell inside
deploy/local/local-prod.sh down       # stop, data kept
deploy/local/local-prod.sh reset-db   # drop everything in the database, load the demo data
deploy/local/local-prod.sh destroy    # remove the container, its database and its uploads
```

| | |
|---|---|
| Web app | `http://localhost:10001` (`TP_LOCAL_PORT` changes the port when the container is created) |
| API | `http://localhost:10001/api` |
| Logins | `master@test.com` / `1234`, `admin@test.com` / `1234` |
| Demo clinic token | `paris000paris000paris000paris000` |
| Desktop app | Build NewShare with `-PserverBaseUrl=http://localhost:10001` |

`deploy` uses your working tree, uncommitted changes included. It does not change the database schema:
after a schema change, run `reset-db`.

## Differences from the test server

- Only this computer can open it, because the demo logins have a public password.
- There is no HTTPS proxy in front, so MCP refuses tokens (it needs HTTPS).
- The backup job and desktop app releases are not set up, and no email is sent.
- Node, nginx and MariaDB are whatever Ubuntu 26.04 had when the image was built. To refresh them:
  `destroy`, `podman rmi localhost/tp-local`, `up`.

It has nothing to do with `tp-mariadb`, the database of the browser tests. Both can run at once.

`task-protocoller.service` and `nginx-site.conf` are copies of the files in
[`docs/container_deployment.md`](../../docs/container_deployment.md). Change both together.
