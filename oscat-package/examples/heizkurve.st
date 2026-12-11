(* Heizkurve mit OSCAT HEAT_TEMP, gemittelte Aussentemperatur mit FT_PT1, Taupunkt *)
VAR_INPUT
	T_Aussen : REAL;            (* msg.topic = T_Aussen *)
	T_Raum   : REAL := 21.0;
	Feuchte  : REAL := 50.0;
END_VAR
VAR_OUTPUT
	Vorlauf  : REAL;            (* Soll-Vorlauftemperatur *)
	Heizen   : BOOL;
	Taupunkt : REAL;
	T_Mittel : REAL;
END_VAR
VAR
	glaetten : FT_PT1;
	kurve    : HEAT_TEMP;
END_VAR

glaetten(in := T_Aussen, T := T#30M);                 (* Gebaeudetraegheit *)
T_Mittel := glaetten.out;
kurve(T_EXT := T_Mittel, T_INT := 21.0, TY_MAX := 55.0, TY_MIN := 25.0,
      TY_CONFIG := 55.0, T_EXT_CONFIG := -12.0, C := 1.3, H := 3.0);
Vorlauf  := ROUND(kurve.TY, 1);
Heizen   := kurve.HEAT;
Taupunkt := ROUND(DEW_TEMP(Feuchte, T_Raum), 1);
