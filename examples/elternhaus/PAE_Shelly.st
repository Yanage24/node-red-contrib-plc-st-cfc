(* PAE: alle Shelly-Statusmeldungen (shelly/+/+/status/+) in die GVL schreiben *)
VAR_INPUT
	MSG_TOPIC   : STRING(120);
	MSG_PAYLOAD : tShellyStatus;
END_VAR
VAR_OUTPUT
	Unbekannt : STRING(120);    (* Topic ohne Zuordnung, zur Kontrolle *)
END_VAR
VAR
	i, p, id : INT;
	gw       : STRING(60);
	komp     : STRING(40);
	typ      : STRING(20);
	treffer  : BOOL;
END_VAR

(* Topic: shelly/<etage>/<gateway>/status/<typ>:<id> *)
p := FIND(MSG_TOPIC, '/status/');
IF p = 0 THEN RETURN; END_IF;
gw   := LEFT(MSG_TOPIC, p - 1);
komp := MID(MSG_TOPIC, LEN(MSG_TOPIC) - p - 7, p + 8);
p    := FIND(komp, ':');
IF p = 0 THEN RETURN; END_IF;
typ  := LEFT(komp, p - 1);
id   := STRING_TO_INT(MID(komp, LEN(komp) - p, p + 1));

(* Ein Fuehler darf mehrere Raeume versorgen, deshalb alle Zeilen pruefen *)
treffer := FALSE;
FOR i := 1 TO ANZ_RAEUME DO
	IF Geraete[i].Gw = gw THEN
		IF typ = 'blutrv' AND id = Geraete[i].Trv THEN
			Raum[i].Soll      := MSG_PAYLOAD.target_C;
			Raum[i].TrvIst    := MSG_PAYLOAD.current_C;
			Raum[i].VentilPos := MSG_PAYLOAD.pos;
			Raum[i].TrvBat    := MSG_PAYLOAD.battery;
			Raum[i].TrvZeit   := NOW();
			IF Geraete[i].Temp < 0 THEN        (* ohne Raumfuehler: Kopftemperatur *)
				Raum[i].Ist := MSG_PAYLOAD.current_C;
				Raum[i].IstZeit := NOW();
			END_IF;
			treffer := TRUE;
		ELSIF typ = 'bthomesensor' AND id = Geraete[i].Temp THEN
			Raum[i].Ist := MSG_PAYLOAD.value;
			Raum[i].IstZeit := NOW();
			treffer := TRUE;
		ELSIF typ = 'bthomesensor' AND id = Geraete[i].Hum THEN
			Raum[i].Feuchte := MSG_PAYLOAD.value;
			treffer := TRUE;
		ELSIF typ = 'bthomesensor' AND id = Geraete[i].Bat THEN
			Raum[i].SensorBat := MSG_PAYLOAD.value;
			treffer := TRUE;
		ELSIF typ = 'bthomedevice' AND id = Geraete[i].Dev THEN
			Raum[i].SensorBat := MSG_PAYLOAD.battery;
			treffer := TRUE;
		END_IF;
	END_IF;
END_FOR;

IF NOT treffer THEN Unbekannt := MSG_TOPIC; END_IF;
