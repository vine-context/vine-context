### Faster joins where UDP is blocked

On a network that blocks UDP, a join through a TURN server now takes about 2.5 seconds. It took about 14 when the server was set for UDP. Such a server is now asked over TCP from the start, not only after 6 seconds without an answer, and once a TURN server has lent an address Vine waits only half a second for others.
