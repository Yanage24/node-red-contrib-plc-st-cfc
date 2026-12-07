(* PAA: Sollwert aus dem Dashboard an das BLU TRV (BluTRV.Call / TRV.SetTarget)
   Eingang: msg.topic = Raumschluessel, msg.payload = Solltemperatur *)
VAR_INPUT
	MSG_TOPIC   : STRING(20);
	MSG_PAYLOAD : REAL;
END_VAR
VAR_OUTPUT
	Befehl : tMsgRpc;           (* Topic leer = nichts senden *)
END_VAR
VAR
	i    : INT;
	soll : REAL;
END_VAR

Befehl.Topic := '';
soll := LIMIT(4.0, MSG_PAYLOAD, 30.0);               (* Bereich BLU TRV *)
soll := INT_TO_REAL(REAL_TO_INT(soll * 10.0)) / 10.0; (* Aufloesung 0.1 *)

FOR i := 1 TO ANZ_RAEUME DO
	IF Geraete[i].Name = MSG_TOPIC AND Geraete[i].Trv >= 0 THEN
		IF soll <> Raum[i].Soll THEN                  (* Anti-Ping-Pong *)
			Raum[i].SollVorgabe := soll;
			Befehl.Topic := CONCAT(Geraete[i].Gw, '/rpc');
			Befehl.Payload.id := 1;
			Befehl.Payload.src := 'nodered';
			Befehl.Payload.method := 'BluTRV.Call';
			Befehl.Payload.params.id := Geraete[i].Trv;
			Befehl.Payload.params.method := 'TRV.SetTarget';
			Befehl.Payload.params.params.id := 0;
			Befehl.Payload.params.params.target_C := soll;
		END_IF;
		EXIT;
	END_IF;
END_FOR;
