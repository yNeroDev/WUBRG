package app.arcana.collection;

import com.getcapacitor.BridgeActivity;
import android.os.Bundle;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(CardTextPlugin.class);
        registerPlugin(TableScreenPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
