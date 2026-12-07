(* ============================================================
   Elternhaus: Datentypen und GVL
   Reihenfolge beachten: zuerst alle TYPE, danach die VAR_GLOBAL
   ============================================================ *)

TYPE tGeraet :                  (* Zeile der Geraetetabelle, -1 = kein Geraet *)
STRUCT
	Name : STRING(20);          (* Raumschluessel, wie im Dashboard-Topic *)
	Gw   : STRING(40);          (* Topic-Prefix des Gateways *)
	Trv  : INT;                 (* blutrv:<id> *)
	Temp : INT;                 (* bthomesensor:<id> Temperatur *)
	Hum  : INT;                 (* bthomesensor:<id> Feuchte *)
	Bat  : INT;                 (* bthomesensor:<id> Batterie Fuehler *)
	Dev  : INT;                 (* bthomedevice:<id> des H&T *)
END_STRUCT
END_TYPE

TYPE tRaum :
STRUCT
	Ist         : REAL;         (* Raumtemperatur vom H&T *)
	Feuchte     : REAL;
	Soll        : REAL;         (* Rueckmeldung Sollwert vom TRV *)
	SollVorgabe : REAL;         (* zuletzt gesendeter Sollwert *)
	VentilPos   : REAL;
	TrvIst      : REAL;         (* Kopftemperatur TRV *)
	TrvBat      : REAL;
	SensorBat   : REAL;
	IstZeit     : DT;           (* letzte Meldung Raumtemperatur *)
	TrvZeit     : DT;           (* letzte Meldung TRV *)
END_STRUCT
END_TYPE

TYPE tShellyStatus :            (* alle Felder der Shelly-Statusmeldungen, die wir brauchen *)
STRUCT
	target_C  : REAL;
	current_C : REAL;
	pos       : REAL;
	battery   : REAL;
	rssi      : REAL;
	value     : REAL;
END_STRUCT
END_TYPE

TYPE tHeizung :
STRUCT
	Freigabe      : BOOL := TRUE;
	Grund         : STRING;
	VentilMax     : REAL;
	Fuehrungsraum : STRING(20);
	RaumMin       : REAL;
END_STRUCT
END_TYPE

(* MQTT-Nachrichten: Struktur mit Topic und Payload wird als eigene Nachricht gesendet *)
TYPE tTrvSetTarget : STRUCT id : INT; target_C : REAL; END_STRUCT END_TYPE
TYPE tBluTrvCall   : STRUCT id : INT; method : STRING(20); params : tTrvSetTarget; END_STRUCT END_TYPE
TYPE tRpc          : STRUCT id : INT; src : STRING(20); method : STRING(20); params : tBluTrvCall; END_STRUCT END_TYPE
TYPE tMsgRpc       : STRUCT Topic : STRING(80); Payload : tRpc; END_STRUCT END_TYPE
TYPE tMsgText      : STRUCT Topic : STRING(80); Payload : STRING(20); END_STRUCT END_TYPE

VAR_GLOBAL CONSTANT
	ANZ_RAEUME : INT := 10;
END_VAR

VAR_GLOBAL
	(* Geraetetabelle aus dem bisherigen Flow uebernommen, -1 = Komponente fehlt.
	   Gw = Topic-Prefix des Gateways, IDs = Komponenten-ID im Topic (blutrv:200 usw.) *)
	Geraete : ARRAY[1..ANZ_RAEUME] OF tGeraet := [
		(Name := 'esszimmer',    Gw := 'shelly/eg/gw-esszimmer',     Trv := 200, Temp := 219, Hum := 218, Bat := 216, Dev := 204),
		(Name := 'wohnzimmer',   Gw := 'shelly/eg/gw-esszimmer',     Trv := 201, Temp := 219, Hum := 218, Bat := 216, Dev := 204),
		(Name := 'entree',       Gw := 'shelly/eg/gw-esszimmer',     Trv := 202, Temp := 228, Hum := 227, Bat := 226, Dev := 206),
		(Name := 'kueche',       Gw := 'shelly/eg/gw-esszimmer',     Trv := 203, Temp := 224, Hum := 223, Bat := 221, Dev := 205),
		(Name := 'jannis',       Gw := 'shelly/1og/gw-jannis',       Trv := 200, Temp := 219, Hum := 218, Bat := 216, Dev := 204),
		(Name := 'korridor',     Gw := 'shelly/1og/gw-jannis',       Trv := 203, Temp := 231, Hum := 230, Bat := 229, Dev := 207),
		(Name := 'levin',        Gw := 'shelly/1og/gw-bad',          Trv := 200, Temp := 207, Hum := 206, Bat := 204, Dev := 201),
		(Name := 'bad',          Gw := 'shelly/1og/gw-bad',          Trv := 201, Temp := 215, Hum := 214, Bat := 213, Dev := 203),
		(Name := 'schlafzimmer', Gw := 'shelly/2og/gw-schlafzimmer', Trv := 200, Temp := 211, Hum := 210, Bat := 208, Dev := 202),
		(Name := 'badezimmer',   Gw := 'shelly/2og/gw-schlafzimmer', Trv := 201, Temp := 215, Hum := 214, Bat := 212, Dev := 203)
	];
	Raum    : ARRAY[1..ANZ_RAEUME] OF tRaum;
	Heizung : tHeizung;
END_VAR
