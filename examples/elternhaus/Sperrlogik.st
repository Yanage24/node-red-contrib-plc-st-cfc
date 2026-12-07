(* Heizkreis-Sperrlogik: sperrt den Heizkreis, wenn alle Ventile 15 min zu sind
   Sicherheit hat Vorrang: ohne aktuelle Ventildaten oder bei Raum < 16 °C immer Freigabe *)
VAR_OUTPUT
	Relais : tMsgText;          (* Befehl an den Shelly im Keller *)
	Grund  : STRING;
END_VAR
VAR
	tSperrVerz, tMinSperr : TON;
	Gesperrt       : BOOL;      (* Start: freigegeben = sicherer Zustand *)
	i              : INT;
	jetzt          : DT;
	ventilMax      : REAL;
	raumMin        : REAL;
	ventilGueltig  : BOOL;
	raumMinGueltig : BOOL;
END_VAR

(* Fuehrungsraum und tiefste Raumtemperatur, nur aus aktuellen Meldungen *)
jetzt := NOW();
ventilGueltig := FALSE; raumMinGueltig := FALSE;
ventilMax := 0.0; raumMin := 99.0;
FOR i := 1 TO ANZ_RAEUME DO
	IF Raum[i].TrvZeit + T#30M > jetzt THEN
		ventilGueltig := TRUE;
		IF Raum[i].VentilPos > ventilMax THEN
			ventilMax := Raum[i].VentilPos;
			Heizung.Fuehrungsraum := Geraete[i].Name;
		END_IF;
	END_IF;
	IF Raum[i].IstZeit + T#10M > jetzt AND Raum[i].Ist < raumMin THEN
		raumMin := Raum[i].Ist;
		raumMinGueltig := TRUE;
	END_IF;
END_FOR;

tSperrVerz(IN := ventilGueltig AND ventilMax < 5.0 AND NOT Gesperrt, PT := T#15M);
tMinSperr(IN := Gesperrt, PT := T#20M);

IF NOT ventilGueltig THEN
	Gesperrt := FALSE;  Grund := 'Freigabe: keine aktuellen Ventildaten';
ELSIF raumMinGueltig AND raumMin < 16.0 THEN
	Gesperrt := FALSE;  Grund := 'Freigabe: Frostschutz Raum';
ELSIF tSperrVerz.Q THEN
	Gesperrt := TRUE;   Grund := 'Gesperrt: alle Ventile zu';
ELSIF Gesperrt AND ventilMax >= 15.0 AND tMinSperr.Q THEN
	Gesperrt := FALSE;  Grund := 'Freigabe: Ventil offen';
ELSIF NOT Gesperrt THEN
	Grund := 'Freigabe: Ventile offen';
END_IF;

Heizung.Freigabe  := NOT Gesperrt;
Heizung.Grund     := Grund;
Heizung.VentilMax := ventilMax;
Heizung.RaumMin   := raumMin;

(* Shelly ein = Kontakt zu = Heizkreis freigegeben *)
Relais.Topic   := 'shelly/keller/hk-sperre/command/switch:0';
Relais.Payload := SEL(Gesperrt, 'on', 'off');
