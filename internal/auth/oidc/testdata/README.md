# IANA Special-Purpose Address Registries

Unmodified copies of IANA's CSV files, downloaded 2026-11-27T15:13:22+09:00:

- `iana-ipv4-special-registry-1.csv` — https://www.iana.org/assignments/iana-ipv4-special-registry/iana-ipv4-special-registry-1.csv
- `iana-ipv6-special-registry-1.csv` — https://www.iana.org/assignments/iana-ipv6-special-registry/iana-ipv6-special-registry-1.csv

SHA-256:

```
cbc4b7653c8bc640ba1e8e5d4ebbf11e7c7a1d867e7f1593aad001d3f8632aac  iana-ipv4-special-registry-1.csv
bf56772aef97fbf9b4a27c98b8511f2bb1ba96da4b9ccc12ab203a2496faba66  iana-ipv6-special-registry-1.csv
```

Test data only: `TestPicture_registryIsRefused` (`../picture_test.go`) reads every
address block and requires `blockedPrefixes` (`../picture.go`) to refuse each one
(ruling E-80 §2.6). Nothing embeds these files in the binary. To refresh, download
both files again over these names, update the date and sums above, and add to
`blockedPrefixes` whatever the test then reports as not refused.
